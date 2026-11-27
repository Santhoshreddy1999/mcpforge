package dev.mcpforge.repository;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mcpforge.common.errors.ApiException;
import dev.mcpforge.common.errors.ErrorCodes;
import dev.mcpforge.config.McpforgeProperties;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/**
 * Pushes a file set as one commit through the GitHub Git Data API (refs, commits, trees). Files
 * below the target directory that are not part of the new set are removed in the same commit.
 */
@Component
public class GitHubClient {

    private static final Logger log = LoggerFactory.getLogger(GitHubClient.class);

    public record PushResult(String commitSha, String commitUrl) {
    }

    private final RestClient rest;
    private final ObjectMapper mapper;

    public GitHubClient(McpforgeProperties properties, RestClient.Builder builder, ObjectMapper mapper) {
        String apiUrl = properties.github() == null || properties.github().apiUrl() == null
                ? "https://api.github.com" : properties.github().apiUrl();
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(60));
        this.rest = builder.clone()
                .baseUrl(apiUrl)
                .requestFactory(factory)
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("X-GitHub-Api-Version", "2022-11-28")
                .build();
        this.mapper = mapper;
    }

    /**
     * @param repository {@code owner/name}
     * @param directory  target directory inside the repository ({@code ""} for the root)
     * @param files      path (relative to {@code directory}) to UTF-8 content
     */
    public PushResult push(String token, String repository, String branch, String directory,
                           Map<String, String> files, String message) {
        String auth = "Bearer " + token;
        String parentSha;
        boolean branchExists = true;
        JsonNode ref = getOrNull(auth, "/repos/" + repository + "/git/ref/heads/" + branch);
        if (ref != null) {
            parentSha = ref.path("object").path("sha").asText();
        } else {
            branchExists = false;
            JsonNode repo = get(auth, "/repos/" + repository);
            String defaultBranch = repo.path("default_branch").asText("main");
            JsonNode base = getOrNull(auth, "/repos/" + repository + "/git/ref/heads/" + defaultBranch);
            if (base == null) {
                throw ApiException.unprocessable(ErrorCodes.UPSTREAM_ERROR,
                        "The repository has no commits yet; initialize it with a first commit and push again");
            }
            parentSha = base.path("object").path("sha").asText();
        }
        JsonNode parent = get(auth, "/repos/" + repository + "/git/commits/" + parentSha);
        String baseTree = parent.path("tree").path("sha").asText();

        String prefix = directory == null || directory.isBlank() ? "" : directory + "/";
        ArrayNode entries = mapper.createArrayNode();
        Set<String> paths = new HashSet<>();
        files.forEach((path, content) -> {
            String full = prefix + path;
            paths.add(full);
            ObjectNode entry = entries.addObject();
            entry.put("path", full);
            entry.put("mode", "100644");
            entry.put("type", "blob");
            entry.put("content", content);
        });
        JsonNode existing = get(auth, "/repos/" + repository + "/git/trees/" + baseTree + "?recursive=1");
        if (existing.path("truncated").asBoolean(false)) {
            log.warn("Tree of {} is truncated; stale files below '{}' are not removed", repository, directory);
        } else {
            for (JsonNode item : existing.path("tree")) {
                String path = item.path("path").asText();
                if ("blob".equals(item.path("type").asText()) && (prefix.isEmpty() || path.startsWith(prefix))
                        && !paths.contains(path)) {
                    ObjectNode entry = entries.addObject();
                    entry.put("path", path);
                    entry.put("mode", item.path("mode").asText("100644"));
                    entry.put("type", "blob");
                    entry.putNull("sha");
                }
            }
        }
        ObjectNode treeRequest = mapper.createObjectNode();
        treeRequest.put("base_tree", baseTree);
        treeRequest.set("tree", entries);
        String treeSha = post(auth, "/repos/" + repository + "/git/trees", treeRequest).path("sha").asText();

        ObjectNode commitRequest = mapper.createObjectNode();
        commitRequest.put("message", message);
        commitRequest.put("tree", treeSha);
        commitRequest.putArray("parents").add(parentSha);
        JsonNode commit = post(auth, "/repos/" + repository + "/git/commits", commitRequest);
        String commitSha = commit.path("sha").asText();

        if (branchExists) {
            ObjectNode update = mapper.createObjectNode();
            update.put("sha", commitSha);
            update.put("force", false);
            send(auth, "PATCH", "/repos/" + repository + "/git/refs/heads/" + branch, update);
        } else {
            ObjectNode create = mapper.createObjectNode();
            create.put("ref", "refs/heads/" + branch);
            create.put("sha", commitSha);
            post(auth, "/repos/" + repository + "/git/refs", create);
        }
        String url = commit.path("html_url").asText(null);
        if (url == null || url.isBlank()) {
            url = "https://github.com/" + repository + "/commit/" + commitSha;
        }
        return new PushResult(commitSha, url);
    }

    private JsonNode get(String auth, String path) {
        return exchange(() -> rest.get().uri(path).header("Authorization", auth).retrieve().body(JsonNode.class));
    }

    private JsonNode getOrNull(String auth, String path) {
        try {
            return rest.get().uri(path).header("Authorization", auth).retrieve().body(JsonNode.class);
        } catch (RestClientResponseException e) {
            if (e.getStatusCode().value() == 404) {
                return null;
            }
            throw translate(e);
        } catch (ResourceAccessException e) {
            throw unavailable(e);
        }
    }

    private JsonNode post(String auth, String path, JsonNode body) {
        return send(auth, "POST", path, body);
    }

    private JsonNode send(String auth, String method, String path, JsonNode body) {
        return exchange(() -> rest.method(org.springframework.http.HttpMethod.valueOf(method)).uri(path)
                .header("Authorization", auth)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class));
    }

    private JsonNode exchange(java.util.function.Supplier<JsonNode> call) {
        try {
            JsonNode result = call.get();
            return result == null ? mapper.createObjectNode() : result;
        } catch (RestClientResponseException e) {
            throw translate(e);
        } catch (ResourceAccessException e) {
            throw unavailable(e);
        }
    }

    private static ApiException translate(RestClientResponseException e) {
        int status = e.getStatusCode().value();
        String detail = switch (status) {
            case 401 -> "GitHub rejected the token of the repository credential";
            case 403 -> "The GitHub token lacks permission to push to this repository";
            case 404 -> "Repository or branch not found, or the token cannot access it";
            case 409 -> "GitHub reported a conflict (the branch moved or the repository is empty)";
            case 422 -> "GitHub rejected the commit: " + githubMessage(e);
            default -> "GitHub API error " + status;
        };
        HttpStatus httpStatus = status == 409 ? HttpStatus.CONFLICT
                : status >= 500 ? HttpStatus.BAD_GATEWAY : HttpStatus.UNPROCESSABLE_ENTITY;
        return new ApiException(httpStatus, status == 409 ? ErrorCodes.CONFLICT : ErrorCodes.UPSTREAM_ERROR, detail);
    }

    private static String githubMessage(RestClientResponseException e) {
        String body = e.getResponseBodyAsString();
        int at = body.indexOf("\"message\"");
        if (at < 0) {
            return "unprocessable request";
        }
        int start = body.indexOf('"', body.indexOf(':', at) + 1);
        int end = start < 0 ? -1 : body.indexOf('"', start + 1);
        return start < 0 || end < 0 ? "unprocessable request" : body.substring(start + 1, Math.min(end, start + 300));
    }

    private static ApiException unavailable(ResourceAccessException e) {
        log.warn("GitHub API unreachable: {}", e.getMessage());
        return new ApiException(HttpStatus.BAD_GATEWAY, ErrorCodes.UPSTREAM_ERROR, "GitHub API is unreachable");
    }
}
