# MCPForge UML and Mermaid diagrams

These diagrams cover the models, state machines and flows that the rest of the documentation describes in prose. They render on GitHub. The system-level diagrams are in [architecture.md](architecture.md) and the database diagram is in [database.md](database.md).

## 1. Manifest class diagram (UML)

The manifest is the single source of truth. Every generated server is a pure function of it.

```mermaid
classDiagram
    direction LR
    class Manifest {
        +apiVersion: "mcpforge.dev/v1"
        +kind: "MCPServer"
        +integration(id) Integration
        +tool(name) ToolSpec
        +activeTools() ToolSpec[]
    }
    class Metadata {
        +name: Identifier
        +version: semver
        +displayName
    }
    class RuntimeSpec {
        +language: python | typescript
        +transports: stdio | streamable-http
    }
    class AuthSpec {
        +type: none | api_key | oauth2
    }
    class Integration {
        <<abstract>>
        +id: Identifier
        +readOnly: bool
    }
    class RestIntegration
    class SqlIntegration {
        +type: postgres | mysql
    }
    class MongoIntegration
    class RedisIntegration
    class FilesystemIntegration
    class LlmIntegration
    class ToolSpec {
        +name: Identifier
        +operation: read | write | destructive
        +enabled: bool
        +timeoutSeconds: float
        +dependsOn: Identifier[]
    }
    class Approval {
        +status: not_required | pending | approved | rejected
        +approvedBy
        +note
    }
    class Handler {
        <<union>>
    }
    class HttpHandler
    class SqlHandler {
        +mode: many | one | scalar | execute
        +requireMatch: bool
    }
    class MongoHandler
    class RedisHandler
    class FilesystemHandler {
        +writeMode: upsert | create | replace
    }
    class LlmHandler
    class StaticHandler
    class CodeHandler {
        +language: python | typescript
        +status: complete | scaffold
    }
    class ResourceSpec {
        +uri: template
    }
    class PromptSpec
    class PromptArgument {
        +required: bool
        +default
    }
    class DevFixtures

    Manifest "1" *-- "1" Metadata
    Manifest "1" *-- "1" RuntimeSpec
    Manifest "1" *-- "1" AuthSpec
    Manifest "1" *-- "0..*" Integration
    Manifest "1" *-- "0..*" ToolSpec
    Manifest "1" *-- "0..*" ResourceSpec
    Manifest "1" *-- "0..*" PromptSpec
    Manifest "1" *-- "1" DevFixtures
    Integration <|-- RestIntegration
    Integration <|-- SqlIntegration
    Integration <|-- MongoIntegration
    Integration <|-- RedisIntegration
    Integration <|-- FilesystemIntegration
    Integration <|-- LlmIntegration
    ToolSpec "1" *-- "1" Approval
    ToolSpec "1" --> "1" Handler
    Handler <|-- HttpHandler
    Handler <|-- SqlHandler
    Handler <|-- MongoHandler
    Handler <|-- RedisHandler
    Handler <|-- FilesystemHandler
    Handler <|-- LlmHandler
    Handler <|-- StaticHandler
    Handler <|-- CodeHandler
    ToolSpec "1" --> "0..*" Integration : uses
    ResourceSpec "1" --> "1" Handler
    PromptSpec "1" *-- "0..*" PromptArgument
```

## 2. Tool lifecycle state machine

A tool is registered in a generated server only when it is enabled and, for writes, approved. Excluded tools are reported at generation time and never reach the server.

```mermaid
stateDiagram-v2
    [*] --> Drafted: manifest authored
    Drafted --> Validated: validate passes
    Drafted --> Drafted: lint errors fixed
    Validated --> ReadTool: operation = read
    Validated --> PendingApproval: operation = write or destructive
    PendingApproval --> Approved: human approves
    PendingApproval --> Rejected: human rejects
    Rejected --> PendingApproval: revised and resubmitted
    ReadTool --> Registered
    Approved --> Registered
    Registered --> Disabled: enabled = false
    Disabled --> Registered: enabled = true
    Registered --> [*]: server regenerated
```

## 3. Generator pipeline (activity view)

```mermaid
flowchart TD
    A[Manifest YAML or JSON] --> B{Schema valid?}
    B -- no --> X1[[Report schema errors]]
    B -- yes --> C[Normalize<br/>defaults, ids, env names]
    C --> D[Semantic lint<br/>errors block, warnings report]
    D -- errors --> X2[[Stop: nothing generated]]
    D -- ok --> E[Select active tools<br/>enabled and approved]
    E --> F[Target emitter<br/>Python or TypeScript]
    F --> G[Runtime adapters copied verbatim]
    G --> H[Tests, Dockerfile,<br/>compose, Kubernetes, client configs]
    H --> I{Existing project?}
    I -- sync conflict --> X3[[Refuse unless --force<br/>or sync plan accepted]]
    I -- clean --> J[Write project or zip]
    J --> K[Generated suite runs<br/>without MCPForge]
```

## 4. Tool call sequence inside a generated server

```mermaid
sequenceDiagram
    autonumber
    actor Client as MCP client
    participant Srv as MCP server
    participant Pol as Policy guard
    participant H as Tool handler
    participant Ad as Adapter
    participant Ext as Integration
    Client->>Srv: tools/call name, arguments
    Srv->>Srv: validate arguments against input schema
    Srv->>Pol: enter guard(policy)
    Pol->>Pol: check principal and scopes
    alt missing scope or anonymous
        Pol-->>Srv: ToolError (denied)
        Srv-->>Client: error result
    else allowed
        Pol->>H: run with timeout
        H->>H: render templates with args and built-ins
        H->>Ad: run statement or request
        Ad->>Ext: parameterized call, read-only where declared
        Ext-->>Ad: rows or response
        alt zero rows and requireMatch
            Ad-->>H: not_found
            H-->>Pol: ToolError
        else success
            Ad-->>H: data
            H->>H: project onto output schema
            H-->>Pol: result
        end
        Pol->>Pol: metrics and redacted audit log
        Pol-->>Srv: result
        Srv-->>Client: structured content
    end
```

## 5. Runtime server lifecycle

The runtime reports one of these statuses for each managed server (see [runtime-api.md](api/runtime-api.md)).

```mermaid
stateDiagram-v2
    [*] --> STOPPED
    STOPPED --> BUILDING: start
    BUILDING --> STARTING: image built
    BUILDING --> FAILED: build error
    STARTING --> RUNNING: container up
    STARTING --> FAILED: exited during start
    RUNNING --> UNHEALTHY: health check fails
    UNHEALTHY --> RUNNING: health recovers
    UNHEALTHY --> FAILED: retries exhausted
    RUNNING --> STOPPING: stop or restart
    UNHEALTHY --> STOPPING: stop
    STOPPING --> STOPPED: container removed
    FAILED --> BUILDING: start again
    FAILED --> STOPPED: stop
    STOPPED --> [*]: delete
```

## 6. Approval and deployment sequence

Writes and deployments both pass a human gate. Nothing is enabled by the generator on its own.

```mermaid
sequenceDiagram
    actor Dev as Developer
    actor Owner as Approver
    participant FE as Frontend
    participant BE as Management API
    participant Gen as Generator
    participant Rt as Runtime
    Dev->>FE: add write tool
    FE->>BE: save tool (operation write)
    BE->>BE: approval status = pending, audit entry
    Dev->>FE: generate
    FE->>BE: POST generate
    BE->>Gen: manifest (write tool excluded)
    Gen-->>BE: project with warning approval_pending
    Owner->>FE: review tool and SQL
    FE->>BE: approve (note required)
    BE->>BE: approval status = approved, approvedBy, audit entry
    Dev->>FE: generate again
    BE->>Gen: manifest (write tool included)
    Gen-->>BE: project with write tool
    Owner->>FE: deploy version
    FE->>BE: POST deploy (requires deploy permission)
    BE->>Rt: start with artifact and env
    Rt-->>BE: status RUNNING
    BE-->>FE: deployment recorded
```

## 7. Component dependencies (UML package view)

```mermaid
flowchart LR
    subgraph Platform
      FE[frontend<br/>Angular]
      BE[backend<br/>Spring Boot]
      GEN[generator<br/>Python]
      RT[mcp-runtime<br/>FastAPI]
    end
    subgraph Generated[Generated server, standalone]
      MS[MCP server]
      AD[Adapters]
    end
    FE -->|REST /api/v1| BE
    BE -->|internal token| GEN
    BE -->|internal token| RT
    RT -->|Docker API| MS
    MS --> AD
    GEN -. emits .-> MS
    MS -. no import of .-> GEN
```

The dotted arrows are one-way. Generated servers do not import MCPForge code, which is what lets them run on their own.
