package dev.mcpforge.tool;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ApprovalPolicyTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private static ObjectNode tool(String operation) throws Exception {
        return (ObjectNode) MAPPER.readTree("""
                {
                  "name": "add_fuel_entry",
                  "description": "Adds a fuel entry",
                  "operation": "%s",
                  "input": {"type": "object", "properties": {"liters": {"type": "number"}}},
                  "handler": {"type": "sql", "integration": "bike_db", "statement": "INSERT 1", "mode": "execute"}
                }
                """.formatted(operation));
    }

    @ParameterizedTest
    @CsvSource({"read, NOT_REQUIRED", "write, PENDING", "destructive, PENDING"})
    void initialStatusDependsOnOperation(String operation, ApprovalStatus expected) {
        assertThat(ApprovalPolicy.initialStatus(operation)).isEqualTo(expected);
        assertThat(ApprovalPolicy.next(null, null, MAPPER.createObjectNode().put("operation", operation)))
                .isEqualTo(expected);
    }

    @Test
    void missingOperationMeansRead() {
        assertThat(ApprovalPolicy.operation(MAPPER.createObjectNode())).isEqualTo("read");
        assertThat(ApprovalPolicy.requiresApproval(null)).isFalse();
    }

    @Test
    void cosmeticChangesKeepAnApproval() throws Exception {
        ObjectNode before = tool("write");
        ObjectNode after = before.deepCopy().put("description", "Adds one fuel entry").put("title", "Add fuel");
        after.putArray("tags").add("fuel");

        assertThat(ApprovalPolicy.reviewRelevantChange(before, after)).isFalse();
        assertThat(ApprovalPolicy.next(ApprovalStatus.APPROVED, before, after)).isEqualTo(ApprovalStatus.APPROVED);
    }

    @Test
    void handlerInputAccessOrOperationChangesResetToPending() throws Exception {
        ObjectNode before = tool("write");

        ObjectNode handler = before.deepCopy();
        ((ObjectNode) handler.get("handler")).put("statement", "DELETE FROM fuel");
        ObjectNode input = before.deepCopy();
        ((ObjectNode) input.get("input").get("properties")).putObject("bike_id").put("type", "integer");
        ObjectNode access = before.deepCopy();
        access.putObject("access").putArray("scopes").add("fuel:write");
        ObjectNode operation = before.deepCopy().put("operation", "destructive");

        for (ObjectNode changed : new ObjectNode[] {handler, input, access, operation}) {
            assertThat(ApprovalPolicy.next(ApprovalStatus.APPROVED, before, changed))
                    .isEqualTo(ApprovalStatus.PENDING);
            assertThat(ApprovalPolicy.next(ApprovalStatus.REJECTED, before, changed))
                    .isEqualTo(ApprovalStatus.PENDING);
        }
    }

    @Test
    void defaultAccessIsEquivalentToNoAccessBlock() throws Exception {
        ObjectNode before = tool("write");
        ObjectNode after = before.deepCopy();
        after.putObject("access").put("required", true).putArray("scopes");

        assertThat(ApprovalPolicy.reviewRelevantChange(before, after)).isFalse();
    }

    @Test
    void becomingReadOnlyDropsTheRequirement() throws Exception {
        assertThat(ApprovalPolicy.next(ApprovalStatus.APPROVED, tool("write"), tool("read")))
                .isEqualTo(ApprovalStatus.NOT_REQUIRED);
    }

    @Test
    void readToolTurningIntoWriteNeedsApproval() throws Exception {
        assertThat(ApprovalPolicy.next(ApprovalStatus.NOT_REQUIRED, tool("read"), tool("write")))
                .isEqualTo(ApprovalStatus.PENDING);
    }

    @Test
    void pendingStaysPendingOnAnyChange() throws Exception {
        ObjectNode before = tool("write");
        ObjectNode after = before.deepCopy().put("description", "changed");
        assertThat(ApprovalPolicy.next(ApprovalStatus.PENDING, before, after)).isEqualTo(ApprovalStatus.PENDING);
    }
}
