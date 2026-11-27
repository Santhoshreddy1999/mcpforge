"""Offline specification drafter: natural language -> runnable manifest, without an LLM.

The drafter recognises the entities and actions in a description ("fetch fuel records, add fuel
entries, calculate mileage ...") and produces a complete data-backed server: a SQL (or MongoDB)
integration, parameterized tools, resources, a prompt and development fixtures, so the generated
project runs end-to-end with ``docker compose -f docker-compose.dev.yml up``. Write tools are
drafted with pending approval. Results are deterministic, which also makes them testable.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

# --------------------------------------------------------------------------------------
# Vocabulary.
# --------------------------------------------------------------------------------------

READ = {
    "fetch",
    "get",
    "list",
    "view",
    "show",
    "see",
    "browse",
    "retrieve",
    "read",
    "display",
    "check",
    "lookup",
    "query",
    "access",
    "inspect",
    "review",
}
SEARCH = {"search", "find", "filter", "lookup"}
CREATE = {
    "add",
    "create",
    "record",
    "log",
    "insert",
    "register",
    "enter",
    "submit",
    "save",
    "book",
    "schedule",
    "capture",
    "upload",
}
UPDATE = {
    "update",
    "edit",
    "modify",
    "change",
    "adjust",
    "correct",
    "rename",
    "assign",
    "reschedule",
    "close",
    "complete",
}
DELETE = {"delete", "remove", "cancel", "archive", "void", "purge"}
CALC = {
    "calculate",
    "compute",
    "summarize",
    "summarise",
    "analyze",
    "analyse",
    "report",
    "measure",
    "estimate",
    "aggregate",
    "total",
    "forecast",
    "average",
    "count",
}
TRACK = {"track", "manage", "monitor", "maintain", "handle", "organize", "organise", "administer"}
VERBS = READ | SEARCH | CREATE | UPDATE | DELETE | CALC | TRACK

STOP = {
    "for",
    "by",
    "of",
    "with",
    "in",
    "on",
    "from",
    "to",
    "and",
    "or",
    "per",
    "across",
    "over",
    "between",
    "when",
    "where",
    "which",
    "that",
    "including",
    "like",
    "such",
    "as",
    "at",
    "into",
    "via",
    "using",
    "within",
    "if",
    "so",
    "then",
    "while",
    "based",
    "against",
    "about",
    "it",
    "should",
    "can",
    "will",
    "also",
    "i",
    "we",
    "you",
    "please",
    "must",
    "could",
    "would",
    "is",
    "are",
    "be",
    "want",
    "need",
    "let",
    "lets",
    "allow",
    "allows",
}
DETERMINERS = {
    "the",
    "a",
    "an",
    "my",
    "our",
    "their",
    "all",
    "any",
    "each",
    "every",
    "new",
    "existing",
    "current",
    "latest",
    "recent",
    "some",
    "his",
    "her",
    "its",
    "your",
    "me",
    "us",
    "them",
    "this",
    "these",
    "those",
    "past",
    "previous",
    "upcoming",
    "individual",
    "specific",
    "particular",
    "full",
    "complete",
    "detailed",
}
NOT_ENTITIES = {
    "mcp",
    "server",
    "servers",
    "app",
    "apps",
    "application",
    "applications",
    "tool",
    "tools",
    "system",
    "platform",
    "api",
    "apis",
    "assistant",
    "agent",
    "agents",
    "bot",
    "way",
    "ability",
    "things",
    "stuff",
    "data",
    "database",
    "databases",
    "information",
    "details",
    "ai",
    "llm",
    "ui",
    "time",
    "it",
    "them",
    "mysql",
    "mariadb",
    "postgres",
    "postgresql",
    "psql",
    "pg",
    "mongo",
    "mongodb",
    "redis",
    "sql",
    "nosql",
    "docker",
    "kubernetes",
    "python",
    "typescript",
    "java",
    "rest",
    "graphql",
    "json",
    "http",
    "https",
    "oauth",
    "endpoint",
    "endpoints",
    "backend",
    "frontend",
    "use",
    "need",
    "want",
    "like",
}
GENERIC_HEADS = {
    "record",
    "records",
    "entry",
    "entries",
    "log",
    "logs",
    "item",
    "items",
    "history",
    "histories",
    "detail",
    "details",
    "info",
    "information",
    "data",
    "list",
    "lists",
    "report",
    "reports",
    "summary",
    "summaries",
    "stats",
    "statistics",
    "overview",
    "status",
    "statuses",
}
# Nouns that describe *kinds of records* rather than standalone things ("fuel records", "service history").
MODIFIER_NOUNS = {
    "fuel",
    "service",
    "maintenance",
    "repair",
    "sale",
    "sales",
    "attendance",
    "payroll",
    "health",
    "medical",
    "vaccination",
    "training",
    "mileage",
    "usage",
    "time",
    "shift",
    "sleep",
    "water",
    "weight",
    "work",
    "audit",
    "access",
    "login",
    "error",
    "billing",
}
METRIC_WORDS = {
    "mileage",
    "efficiency",
    "economy",
    "consumption",
    "spend",
    "spending",
    "cost",
    "costs",
    "revenue",
    "income",
    "profit",
    "total",
    "totals",
    "average",
    "averages",
    "balance",
    "utilization",
    "duration",
    "level",
    "levels",
}
# Heads that ask for an aggregate rather than records ("expense summary", "sales report").
SUMMARY_HEADS = {
    "summary",
    "summaries",
    "report",
    "reports",
    "breakdown",
    "trend",
    "trends",
    "stats",
    "statistics",
    "overview",
    "analytics",
    "insights",
    "dashboard",
}
# Entities whose tracking implies a monthly roll-up tool.
AUTO_SUMMARY = {"expense", "transaction", "payment", "sale_record", "invoice", "order"}
PROCESS_WORDS = (
    "management|tracking|tracker|inventory|booking|bookings|rental|rentals|maintenance|monitoring|"
    "scheduling|planning|support|desk|helpdesk|ordering|billing|invoicing|accounting|crm|erp|catalog|"
    "catalogue"
)
TAIL_WORDS = (
    "app|application|system|platform|service|business|store|shop|company|portal|tool|software|backend|"
    "product|startup|clinic|database|db|website|site|server|bot"
)
DOMAIN_SUFFIX = (
    rf"(?P<suffix>(?:{PROCESS_WORDS})(?:\s+(?:{PROCESS_WORDS}))?(?:\s+(?:{TAIL_WORDS}))?|"
    rf"(?:{TAIL_WORDS}))"
)
# Suffix words that belong in the display name ("coffee shop", "pet clinic", "support desk").
KEEP_SUFFIX = {"store", "shop", "clinic", "desk", "helpdesk", "crm", "erp"}

IRREGULAR = {
    "people": "person",
    "children": "child",
    "men": "man",
    "women": "woman",
    "data": "data",
    "analyses": "analysis",
    "statuses": "status",
    "buses": "bus",
    "addresses": "address",
    "histories": "history",
    "series": "series",
    "species": "species",
    "news": "news",
    "feet": "foot",
    "mice": "mouse",
    "geese": "goose",
    "teeth": "tooth",
    "indices": "index",
    "matrices": "matrix",
    "boxes": "box",
    "taxes": "tax",
    "classes": "class",
    "businesses": "business",
    "sales": "sale",
}


def singular(word: str) -> str:
    if word in IRREGULAR:
        return IRREGULAR[word]
    for suffix, repl in (("ies", "y"), ("sses", "ss"), ("shes", "sh"), ("ches", "ch"), ("xes", "x"), ("zes", "z")):
        if word.endswith(suffix) and len(word) > len(suffix) + 1:
            return word[: -len(suffix)] + repl
    if word.endswith("s") and not word.endswith(("ss", "us", "is")) and len(word) > 3:
        return word[:-1]
    return word


def plural(word: str) -> str:
    reverse = {v: k for k, v in IRREGULAR.items() if k not in ("data", "series", "species", "news", "sales")}
    if word in reverse:
        return reverse[word]
    if re.search(r"[^aeiou]y$", word):
        return word[:-1] + "ies"
    if word.endswith(("s", "sh", "ch", "x", "z")):
        return word + "es"
    return word + "s"


# --------------------------------------------------------------------------------------
# Entity lexicon: column specs are "name:kind[!]" where ! marks a required column.
# Kinds: text, longtext, int, num, money, float, bool, date, datetime, email, enum(a|b|c).
# --------------------------------------------------------------------------------------

VEHICLE = "name:text! make:text model:text registration:text year:int"
PERSON = "full_name:text! email:email! phone:text created_at:datetime"
LEXICON: dict[str, str] = {
    "fuel_record": "filled_at:date! litres:num! price_per_litre:money! odometer_km:num! station:text",
    "service_record": "serviced_at:date! description:longtext! workshop:text odometer_km:num cost:money!",
    "maintenance_record": "performed_at:date! description:longtext! cost:money! odometer_km:num",
    "repair_record": "repaired_at:date! description:longtext! cost:money! technician:text",
    "expense": "spent_on:date! category:enum(fuel|maintenance|insurance|parking|tolls|other)! amount:money! note:text",
    "trip": "started_at:datetime! distance_km:num! purpose:text",
    "check_in": "checked_in_at:datetime! location:text note:text",
    "bike": VEHICLE,
    "motorcycle": VEHICLE,
    "scooter": VEHICLE,
    "car": VEHICLE,
    "vehicle": VEHICLE,
    "truck": VEHICLE,
    "van": VEHICLE,
    "customer": PERSON,
    "client": PERSON,
    "member": PERSON,
    "patient": "full_name:text! date_of_birth:date phone:text email:email",
    "guest": PERSON,
    "user": "full_name:text! email:email! role:enum(admin|member|viewer)! created_at:datetime",
    "employee": "full_name:text! email:email! department:text title:text hired_on:date",
    "doctor": "full_name:text! specialty:text! email:email",
    "student": "full_name:text! email:email! enrolled_on:date grade_level:int",
    "teacher": "full_name:text! email:email! subject:text",
    "product": "sku:text! name:text! price:money! stock:int! category:text",
    "item": "name:text! quantity:int! location:text",
    "order": "placed_at:datetime! status:enum(pending|paid|shipped|delivered|cancelled)! total:money!",
    "order_item": "product_id:int! quantity:int! unit_price:money!",
    "invoice": "number:text! issued_on:date! due_on:date! amount:money! status:enum(draft|sent|paid|overdue)!",
    "payment": "paid_at:datetime! amount:money! method:enum(card|bank_transfer|cash|upi)! reference:text",
    "transaction": "occurred_at:datetime! amount:money! description:text! category:text",
    "budget": "category:text! month:date! amount:money!",
    "ticket": "title:text! description:longtext status:enum(open|in_progress|resolved|closed)! "
    "priority:enum(low|medium|high|urgent)! assignee:text created_at:datetime",
    "issue": "title:text! description:longtext status:enum(open|in_progress|resolved|closed)! "
    "priority:enum(low|medium|high|urgent)! assignee:text created_at:datetime",
    "bug": "title:text! severity:enum(low|medium|high|critical)! status:enum(open|fixing|fixed|wont_fix)! "
    "created_at:datetime",
    "task": "title:text! status:enum(todo|in_progress|done)! priority:enum(low|medium|high) due_on:date assignee:text",
    "project": "name:text! status:enum(planned|active|on_hold|completed)! starts_on:date ends_on:date",
    "booking": "starts_at:datetime! ends_at:datetime! status:enum(requested|confirmed|cancelled)! guest_name:text! "
    "notes:text",
    "reservation": "starts_at:datetime! party_size:int! status:enum(requested|confirmed|cancelled)! guest_name:text!",
    "appointment": "scheduled_at:datetime! status:enum(scheduled|completed|cancelled|no_show)! reason:text",
    "pet": "name:text! species:enum(dog|cat|bird|rabbit|other)! breed:text born_on:date",
    "course": "code:text! title:text! credits:int! starts_on:date",
    "grade": "score:num! graded_on:date! comment:text",
    "book": "isbn:text! title:text! author:text! published_year:int price:money stock:int!",
    "loan": "borrowed_on:date! due_on:date! returned_on:date",
    "supplier": "name:text! email:email phone:text country:text",
    "vendor": "name:text! email:email phone:text country:text",
    "shipment": "shipped_at:datetime status:enum(pending|in_transit|delivered|returned)! carrier:text "
    "tracking_number:text",
    "delivery": "scheduled_for:date! status:enum(pending|out_for_delivery|delivered|failed)! address:text!",
    "inventory": "sku:text! location:text! quantity:int! reorder_level:int",
    "stock": "sku:text! location:text! quantity:int! reorder_level:int",
    "lead": "full_name:text! email:email! company:text status:enum(new|contacted|qualified|lost)! source:text",
    "contact": "full_name:text! email:email! company:text phone:text",
    "deal": "name:text! stage:enum(prospecting|proposal|negotiation|won|lost)! amount:money! close_on:date",
    "account": "name:text! industry:text plan:enum(free|pro|enterprise)! created_at:datetime",
    "subscription": "plan:text! status:enum(trialing|active|past_due|cancelled)! renews_on:date amount:money!",
    "event": "title:text! starts_at:datetime! location:text capacity:int",
    "note": "title:text! body:longtext! created_at:datetime",
    "document": "title:text! body:longtext! created_at:datetime",
    "review": "rating:int! comment:text created_at:datetime",
    "feedback": "rating:int! comment:text created_at:datetime",
    "room": "number:text! type:enum(single|double|suite)! nightly_rate:money! available:bool!",
    "recipe": "title:text! cuisine:text prep_minutes:int servings:int",
    "workout": "performed_on:date! activity:text! duration_minutes:int! calories:int",
    "meal": "eaten_at:datetime! description:text! calories:int",
    "device": "name:text! type:text! location:text status:enum(active|maintenance|retired)!",
    "sensor": "name:text! type:text! location:text status:enum(active|maintenance|retired)!",
    "asset": "name:text! type:text! location:text status:enum(active|maintenance|retired)!",
    "reading": "recorded_at:datetime! value:float! unit:text!",
    "measurement": "recorded_at:datetime! value:float! unit:text!",
    "incident": "title:text! severity:enum(low|medium|high|critical)! status:enum(open|acknowledged|resolved)! "
    "opened_at:datetime!",
    "alert": "title:text! severity:enum(low|medium|high|critical)! status:enum(open|acknowledged|resolved)! "
    "opened_at:datetime!",
    "property": "name:text! address:text! city:text monthly_rent:money",
    "tenant": PERSON,
    "lease": "starts_on:date! ends_on:date monthly_rent:money!",
    "sale_record": "sold_at:datetime! amount:money! channel:enum(store|online|phone)! note:text",
    "attendance_record": "attended_on:date! status:enum(present|absent|late|excused)!",
    "shift_record": "starts_at:datetime! ends_at:datetime! role:text",
    "time_record": "worked_on:date! hours:num! description:text",
    "vaccination_record": "given_on:date! vaccine:text! next_due_on:date",
    "health_record": "recorded_on:date! weight_kg:num notes:text",
    "medical_record": "recorded_on:date! diagnosis:text! treatment:text",
    "training_record": "completed_on:date! course:text! score:num",
    "category": "name:text! description:text",
    "team": "name:text! description:text",
    "store": "name:text! city:text! opened_on:date",
    "restaurant": "name:text! cuisine:text city:text",
    "hotel": "name:text! city:text! stars:int",
    "flight": "number:text! departs_at:datetime! origin:text! destination:text!",
    "warehouse": "name:text! city:text! capacity:int",
    "campaign": "name:text! channel:enum(email|social|search|display)! budget:money! starts_on:date",
}
FALLBACK_COLUMNS = "name:text! description:text status:text created_at:datetime"

PARENTS = {
    "bike",
    "motorcycle",
    "scooter",
    "car",
    "vehicle",
    "truck",
    "van",
    "customer",
    "client",
    "user",
    "patient",
    "project",
    "account",
    "student",
    "member",
    "employee",
    "pet",
    "property",
    "store",
    "restaurant",
    "hotel",
    "course",
    "team",
    "device",
    "sensor",
    "warehouse",
    "tenant",
    "guest",
}
_VEHICLES = ["bike", "motorcycle", "scooter", "car", "vehicle", "truck", "van"]
# child -> foreign-key groups. Each group lists candidate parents in priority order and links the
# first one present in the draft; the first linked group is the child's primary parent.
RELATIONS: dict[str, list[list[str]]] = {
    "fuel_record": [_VEHICLES],
    "service_record": [_VEHICLES],
    "maintenance_record": [_VEHICLES, ["asset", "device"]],
    "repair_record": [_VEHICLES, ["asset", "device"]],
    "expense": [_VEHICLES, ["project", "employee"]],
    "trip": [_VEHICLES, ["employee", "user"]],
    "order": [["customer", "client", "user", "member"]],
    "order_item": [["order"], ["product"]],
    "invoice": [["customer", "client", "account"]],
    "payment": [["invoice", "order", "customer"]],
    "loan": [["book"], ["member", "student", "customer"]],
    "appointment": [["patient", "pet", "customer", "client"], ["doctor", "employee"]],
    "booking": [["room", "hotel"], ["customer", "guest"]],
    "check_in": [["member", "customer", "guest", "student", "employee", "patient"]],
    "reservation": [["restaurant"], ["customer", "guest"]],
    "reading": [["sensor", "device"]],
    "measurement": [["sensor", "device"]],
    "review": [["product", "restaurant", "hotel", "book"], ["customer", "user"]],
    "shipment": [["order"]],
    "delivery": [["order"]],
    "grade": [["student"], ["course"]],
    "lease": [["property"], ["tenant"]],
    "task": [["project", "team"]],
    "ticket": [["customer", "user", "project"]],
    "issue": [["project"]],
    "bug": [["project"]],
    "deal": [["account", "contact"]],
    "contact": [["account"]],
    "room": [["hotel"]],
    "pet": [["client", "customer"]],
    "stock": [["warehouse", "store"], ["product"]],
    "inventory": [["warehouse", "store"], ["product"]],
    "vaccination_record": [["pet", "patient"]],
    "medical_record": [["patient", "pet"]],
    "health_record": [["pet", "patient", "member"]],
    "subscription": [["customer", "account", "user"]],
    "transaction": [["account", "customer"]],
    "shift_record": [["employee"]],
    "time_record": [["employee"], ["project"]],
    "attendance_record": [["student", "employee", "member"]],
    "training_record": [["employee"]],
    "workout": [["member"]],
    "course": [["teacher"]],
}

SQL_HINTS = [
    (re.compile(r"\b(mysql|mariadb)\b"), "mysql"),
    (re.compile(r"\b(postgres|postgresql|psql|pg)\b"), "postgres"),
    (re.compile(r"\b(mongo|mongodb|document store|nosql)\b"), "mongodb"),
]


# --------------------------------------------------------------------------------------
# Parsing.
# --------------------------------------------------------------------------------------


@dataclass
class Column:
    name: str
    kind: str
    required: bool = False
    enum: tuple[str, ...] = ()
    ref: str | None = None  # referenced table
    ref_label: str | None = None  # referenced entity, for descriptions

    @property
    def numeric(self) -> bool:
        return self.kind in ("int", "num", "money", "float")


@dataclass
class Entity:
    key: str
    table: str
    label: str
    columns: list[Column]
    ops: set[str] = field(default_factory=set)
    metrics: list[str] = field(default_factory=list)
    parent: Entity | None = None
    known: bool = True
    search_by: list[str] = field(default_factory=list)

    @property
    def date_column(self) -> Column | None:
        return next(
            (c for c in self.columns if c.kind in ("date", "datetime") and c.name != "created_at"),
            next((c for c in self.columns if c.kind in ("date", "datetime")), None),
        )

    @property
    def money_column(self) -> Column | None:
        return next((c for c in self.columns if c.kind == "money"), None)

    @property
    def text_columns(self) -> list[Column]:
        return [c for c in self.columns if c.kind in ("text", "longtext", "email") and not c.ref]

    @property
    def enum_column(self) -> Column | None:
        return next(
            (
                c
                for c in self.columns
                if c.kind == "enum" and c.name in ("status", "stage", "category", "priority", "severity")
            ),
            None,
        )

    @property
    def fk(self) -> Column | None:
        return next((c for c in self.columns if c.ref), None)

    @property
    def fks(self) -> list[Column]:
        return [c for c in self.columns if c.ref]

    @property
    def stock_column(self) -> Column | None:
        return next((c for c in self.columns if c.name in ("stock", "quantity") and c.kind == "int"), None)


def parse_columns(spec: str) -> list[Column]:
    out = []
    for token in spec.split():
        name, _, kind = token.partition(":")
        required = kind.endswith("!")
        kind = kind.rstrip("!")
        enum: tuple[str, ...] = ()
        if kind.startswith("enum("):
            enum = tuple(kind[5:-1].split("|"))
            kind = "enum"
        out.append(Column(name, kind, required, enum))
    return out


@dataclass
class Draft:
    entities: dict[str, Entity]
    domain: str | None
    engine: str
    engine_named: bool
    notes: list[str]


def _words(text: str) -> list[str]:
    # Words become SQL identifiers and tool names, so possessives and hyphens are normalised away.
    found = (
        re.sub(r"'s$|'", "", w).replace("-", "_").strip("_") for w in re.findall(r"[a-z][a-z0-9'-]*", text.lower())
    )
    return [w for w in found if w]


SEARCH_BY = re.compile(
    r"\b(?:search|find|filter|look\s*up)\s+(?:for\s+)?(?P<what>(?:[a-z]+\s+){1,3}?)by\s+"
    r"(?P<fields>[a-z_]+(?:\s*(?:,|\band\b|\bor\b)\s*[a-z_]+)*)"
)


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"[.;!?\n]+", text.lower()) if s.strip()]


def _clauses(part: str) -> list[list[str]]:
    pieces = re.split(r"[,()/&]|\band\b|\bor\b|\bthen\b|\balso\b|\bplus\b|\bas well as\b", part)
    return [w for w in (_words(p) for p in pieces) if w]


_SKIP_DOMAIN = (
    DETERMINERS
    | NOT_ENTITIES
    | VERBS
    | STOP
    | {
        "build",
        "make",
        "need",
        "want",
        "give",
        "help",
        "write",
        "develop",
        "design",
        "implement",
        "generate",
        "simple",
        "small",
        "basic",
        "custom",
        "please",
        "is",
        "are",
        "be",
        "i",
        "we",
        "you",
        "online",
        "internal",
        "local",
    }
)


def find_domain(text: str) -> str | None:
    lowered = text.lower()
    patterns = [
        r"\b(?:for|of)\s+(?:my|our|a|an|the|their)?\s*(?P<words>(?:[a-z]+[\s-]){1,3}?)" + DOMAIN_SUFFIX + r"\b",
        r"\b(?P<words>(?:[a-z]+\s+){1,2})" + DOMAIN_SUFFIX + r"\b",
    ]
    for pattern in patterns:
        rx, pos = re.compile(pattern), 0
        while (match := rx.search(lowered, pos)) is not None:
            words = [w for w in _words(match.group("words")) if w not in _SKIP_DOMAIN]
            if words:
                words = words[-2:]
                first_suffix = match.group("suffix").split()[0]
                if first_suffix in KEEP_SUFFIX:
                    words.append(first_suffix)
                return " ".join(words)
            # Retry from the suffix so its first word can name the domain ("a support desk server").
            pos = match.start("suffix")
    match = re.search(r"\bfor\s+(?:my|our)\s+([a-z]+(?:\s+[a-z]+)?)\b", lowered)
    if match:
        words = [w for w in _words(match.group(1)) if w not in _SKIP_DOMAIN]
        if words and (singular(words[-1]) in PARENTS or singular(words[-1]) not in LEXICON):
            return " ".join(words)
    # A leading label such as "A small gym: list members, ..." names the business.
    match = re.match(r"\s*((?:[a-z]+\s+){0,3}[a-z]+)\s*:", lowered)
    if match:
        words = [w for w in _words(match.group(1)) if w not in _SKIP_DOMAIN]
        if words and singular(words[-1]) not in LEXICON:
            return " ".join(words[-2:])
    return None


def _noun_phrase(words: list[str], start: int) -> list[str]:
    phrase: list[str] = []
    for word in words[start:]:
        if word in STOP or (word in VERBS and phrase):
            break
        if word in DETERMINERS or (word in VERBS and not phrase):
            continue
        phrase.append(word)
        if len(phrase) == 3:
            break
    return phrase


def _entity_key(phrase: list[str]) -> tuple[str, str] | None:
    """Return (key, label) for a noun phrase, or None when it is not a domain entity."""
    words = [w for w in phrase if w not in NOT_ENTITIES]
    if not words:
        return None
    head = words[-1]
    modifiers = words[:-1]
    if head in GENERIC_HEADS:
        if not modifiers:
            return None
        base = "_".join(singular(w) for w in modifiers)
        if base in LEXICON and base not in MODIFIER_NOUNS and f"{base}_record" not in LEXICON:
            return base, base.replace("_", " ")
        return f"{base}_record", f"{base.replace('_', ' ')} record"
    words = [*modifiers, singular(head)]
    key = "_".join(words[-2:])
    if key not in LEXICON and words[-1] in LEXICON and words[-1] not in MODIFIER_NOUNS:
        key = words[-1]
    if key in MODIFIER_NOUNS or words[-1] in MODIFIER_NOUNS:
        pair = "_".join(words[-2:])
        key = f"{pair}_record" if f"{pair}_record" in LEXICON else f"{words[-1]}_record"
    if key in METRIC_WORDS:
        return None
    return key, key.replace("_record", " record").replace("_", " ")


def verb_ops(verb: str) -> set[str]:
    ops: set[str] = set()
    if verb in READ:
        ops |= {"list", "get"}
    if verb in SEARCH:
        ops |= {"search", "list"}
    if verb in CREATE:
        ops |= {"create", "list"}
    if verb in UPDATE:
        ops |= {"update", "get"}
    if verb == "cancel":
        ops |= {"cancel", "get"}
    elif verb in DELETE:
        ops |= {"delete", "get"}
    if verb in TRACK:
        ops |= {"list", "get", "create"} | ({"update"} if verb in ("manage", "maintain", "administer") else set())
    return ops


def _is_metric(phrase: list[str]) -> bool:
    return any(w in METRIC_WORDS for w in phrase) or (len(phrase) > 1 and phrase[-1] in SUMMARY_HEADS)


def parse(text: str, *, default_engine: str = "postgres") -> Draft:
    lowered = text.lower()
    engine, named = default_engine, False
    for pattern, value in SQL_HINTS:
        if pattern.search(lowered):
            engine, named = value, True
            break
    domain = find_domain(text)
    entities: dict[str, Entity] = {}
    notes: list[str] = []
    candidates: list[tuple[str, str, set[str]]] = []  # possessive unknowns: "track my personal finances"

    def entity(key: str, label: str) -> Entity:
        if key not in entities:
            spec = LEXICON.get(key)
            table = plural(key) if not key.endswith("_record") else f"{key[:-7]}_records"
            entities[key] = Entity(key, table, label, parse_columns(spec or FALLBACK_COLUMNS), known=spec is not None)
        return entities[key]

    def metric(phrase: list[str]) -> None:
        name = "_".join(w for w in phrase if w not in GENERIC_HEADS) or "_".join(phrase)
        target = _metric_entity(phrase, entities)
        if target is not None:
            target.metrics.append(name)
        else:
            notes.append(name)

    def clause(words: list[str], inherited: str | None, listed: bool) -> tuple[str | None, Entity | None]:
        """Apply one clause; return the verb a following verb-less clause inherits and the clause's entity."""
        verb_at = next((i for i, w in enumerate(words) if w in VERBS), None)
        verb = words[verb_at] if verb_at is not None else inherited
        ops = verb_ops(verb) if verb else {"list", "get"}
        calc = verb in CALC if verb else False
        phrase = _noun_phrase(words, verb_at + 1 if verb_at is not None else 0)
        if not phrase:
            return verb, None
        end = words.index(phrase[-1]) if phrase[-1] in words else len(words)
        primary = None
        if calc or _is_metric(phrase):
            metric(phrase)
        else:
            found = _entity_key(phrase)
            if found is not None:
                key, label = found
                possessive = verb_at is not None and any(w in ("my", "our") for w in words[verb_at + 1 : end])
                if key not in LEXICON and possessive:
                    candidates.append((key, label, ops))
                elif key in LEXICON or listed or verb_at is not None:
                    primary = entity(key, label)
                    primary.ops |= ops
                    if verb in TRACK and key in AUTO_SUMMARY:
                        primary.metrics.append("summary")
        # Further known plural nouns in the clause ("appointments with doctors").
        for word in words[end + 1 :]:
            key = singular(word)
            if key != word and key in LEXICON and key not in MODIFIER_NOUNS and word not in VERBS:
                entity(key, key.replace("_", " ")).ops |= {"list", "get"}
        return verb, primary

    for sentence in _sentences(text):
        head, colon, rest = sentence.partition(":")
        carry: str | None = None
        pending: set[str] = set()  # verbs without an object ("list, create and update tickets")
        for words, listed in [(w, False) for w in _clauses(head)] + [(w, True) for w in _clauses(rest)]:
            if all(w in VERBS or w in DETERMINERS for w in words):
                pending |= {op for w in words for op in verb_ops(w)}
                carry = next((w for w in words if w in VERBS), carry)
                continue
            carry, primary = clause(words, carry, listed)
            if pending and primary is not None:
                primary.ops |= pending
                pending = set()

    if candidates:
        key, label, ops = candidates[0]
        if domain is None and entities:
            domain = " ".join(singular(w) if i == len(label.split()) - 1 else w for i, w in enumerate(label.split()))
        elif not entities:
            entity(key, label).ops |= ops

    for match in SEARCH_BY.finditer(lowered):
        found = _entity_key([w for w in _words(match.group("what")) if w not in DETERMINERS])
        ent = entities.get(found[0]) if found else None
        if ent is None:
            continue
        for word in re.split(r"\s*(?:,|\band\b|\bor\b)\s*", match.group("fields")):
            col = next((c for c in ent.text_columns if c.name in (word, singular(word))), None) or next(
                (c for c in ent.text_columns if singular(word) in c.name.split("_")), None
            )
            if col is not None and col.name not in ent.search_by:
                ent.search_by.append(col.name)

    # Metrics mentioned before their entity ("calculate mileage" then "fuel records") get a second chance.
    for name in list(notes):
        target = _metric_entity(name.split("_"), entities)
        if target is not None:
            target.metrics.append(name)
            notes.remove(name)

    _link_parents(entities, domain, entity)
    return Draft(entities, domain, engine, named, notes)


def _metric_entity(phrase: list[str], entities: dict[str, Entity]) -> Entity | None:
    words = {singular(w) for w in phrase}
    if words & {"mileage", "efficiency", "economy", "consumption"}:
        return next((e for e in entities.values() if {c.name for c in e.columns} >= {"litres", "odometer_km"}), None)
    if words & {"stock", "inventory", "level"}:
        stocked = next((e for e in entities.values() if e.stock_column is not None), None)
        if stocked is not None:
            return stocked
    for ent in entities.values():
        if words & set(ent.key.split("_")) or words & {singular(w) for w in ent.table.split("_")}:
            return ent
    if words & {"spend", "spending", "cost", "costs", "expense", "total", "totals", "budget", "revenue", "income"}:
        return next(
            (e for e in entities.values() if e.money_column is not None and e.date_column is not None),
            next((e for e in entities.values() if e.money_column is not None), None),
        )
    return None


def _link_parents(entities: dict[str, Entity], domain: str | None, make: Any) -> None:
    domain_words = [singular(w) for w in domain.split()] if domain else []
    if len(domain_words) > 1 and domain_words[-1] in KEEP_SUFFIX:
        # "our e-commerce store" names the business itself, not a table of stores.
        domain_words = domain_words[:-1]
    parent_key = next((w for w in reversed(domain_words) if w in PARENTS), None)
    if (
        parent_key is not None
        and parent_key not in entities
        and any(parent_key in sum(RELATIONS.get(k, []), []) or k not in PARENTS for k in entities)
    ):
        make(parent_key, parent_key).ops |= {"list", "get"}

    def depends_on(ent: Entity, other: Entity) -> bool:
        refs = [entities[c.ref_label] for c in ent.fks if c.ref_label in entities]
        return any(r is other or depends_on(r, other) for r in refs)

    for ent in list(entities.values()):
        groups = [[p for p in group if p in entities and p != ent.key] for group in RELATIONS.get(ent.key, [])]
        targets = [group[0] for group in groups if group]
        if not targets and parent_key and parent_key in entities and ent.key != parent_key and ent.key not in PARENTS:
            targets = [parent_key]
        position = 0
        for target in targets:
            parent = entities[target]
            if depends_on(parent, ent):
                continue
            name = f"{parent.key}_id"
            existing = next((c for c in ent.columns if c.name == name), None)
            if existing is not None:
                ent.columns.remove(existing)
            ent.columns.insert(position, Column(name, "int", True, ref=parent.table, ref_label=parent.key))
            position += 1
            if ent.parent is None:
                ent.parent = parent
