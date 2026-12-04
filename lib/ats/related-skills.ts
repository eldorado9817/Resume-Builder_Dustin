import { LEXICON, SkillCategory } from "./lexicon";
import { JdAnalysis } from "./keywords";

/**
 * Skills that travel together in practice.
 *
 * A job description names a fraction of the stack a real engineer in that role
 * would know. Listing only what the JD spells out produces a thin Skills
 * section that reads as a keyword echo, and it misses the adjacent terms a
 * recruiter or a second ATS screen searches for. These pairings let the resume
 * round out a stack without inventing anything implausible: naming Kubernetes
 * implies Helm and containers, naming React implies a bundler and testing.
 */
const CO_OCCURRING: Record<string, string[]> = {
  Kubernetes: ["Helm", "Docker", "Istio", "Container Orchestration", "kubectl"],
  Docker: ["Docker Compose", "Container Registries", "Multi-Stage Builds"],
  AWS: [
    "EC2",
    "S3",
    "AWS Lambda",
    "CloudWatch",
    "IAM",
    "RDS",
    "SQS",
    "SNS",
    "ECS",
    "VPC",
  ],
  Azure: ["Azure Functions", "Azure DevOps", "Blob Storage", "Azure AD"],
  GCP: ["Cloud Run", "Pub/Sub", "GKE", "Cloud Storage"],
  React: ["React Hooks", "Context API", "React Testing Library", "JSX", "Vite"],
  "Next.js": ["Server-Side Rendering", "Static Site Generation", "App Router"],
  "Node.js": ["Express", "npm", "Event Loop", "Streams"],
  Python: ["pandas", "NumPy", "asyncio", "Poetry", "virtualenv"],
  Java: ["Spring Boot", "Maven", "Gradle", "JVM Tuning", "Hibernate"],
  Go: ["Goroutines", "Go Modules", "Channels"],
  TypeScript: ["Type Safety", "Generics", "tsconfig", "ESLint"],
  Kafka: ["Event Streaming", "Consumer Groups", "Schema Registry", "Partitioning"],
  PostgreSQL: ["Query Optimization", "Indexing", "Replication", "Connection Pooling"],
  MySQL: ["Query Optimization", "Indexing", "Replication"],
  MongoDB: ["Aggregation Pipelines", "Sharding", "Document Modeling"],
  Redis: ["Caching Strategies", "Pub/Sub", "Rate Limiting", "Session Storage"],
  "CI/CD": ["Blue-Green Deployment", "Canary Releases", "Rollback Strategies", "Build Pipelines"],
  Terraform: ["Infrastructure as Code", "State Management", "Terraform Modules"],
  Microservices: ["Service Discovery", "API Gateway", "Circuit Breakers", "Bounded Contexts"],
  "REST APIs": ["OpenAPI", "Swagger", "Versioning", "Pagination", "Rate Limiting"],
  GraphQL: ["Schema Design", "Resolvers", "Apollo", "DataLoader"],
  "Machine Learning": ["Model Evaluation", "Feature Engineering", "Hyperparameter Tuning"],
  LLMs: ["Prompt Engineering", "Embeddings", "Token Optimization", "Context Windows"],
  Observability: ["Distributed Tracing", "Structured Logging", "SLIs and SLOs", "Alerting"],
  "Distributed Systems": ["Consensus Algorithms", "Eventual Consistency", "Sharding", "CAP Theorem"],
  "Event-Driven Architecture": ["Message Brokers", "Event Sourcing", "Idempotency", "Dead Letter Queues"],
  Agile: ["Sprint Planning", "Backlog Grooming", "Retrospectives", "Story Estimation"],
  Git: ["Branching Strategies", "Pull Requests", "Code Review", "Trunk-Based Development"],
  "Unit Testing": ["Mocking", "Test Coverage", "Fixtures"],
};

export interface RelatedSkillGroup {
  category: SkillCategory | string;
  /** Terms the JD already names — must appear in the resume. */
  fromJd: string[];
  /** Credible additions the model may draw on to fill the section out. */
  suggestions: string[];
}

/**
 * Builds per-category skill palettes for the categories this job touches.
 *
 * Two sources feed the suggestions: other entries in the same lexicon category,
 * and the co-occurrence table above. Both are filtered against what the JD
 * already names so nothing is offered twice.
 */
export function buildRelatedSkillGroups(
  analysis: JdAnalysis,
  maxPerCategory = 12
): RelatedSkillGroup[] {
  const jdTerms = new Set(analysis.keywords.map((k) => k.term.toLowerCase()));

  // Which categories does this job actually involve, and how heavily?
  const categoryWeight = new Map<string, number>();
  for (const keyword of analysis.keywords) {
    const weight = keyword.priority === "required" ? 2 : 1;
    categoryWeight.set(
      keyword.category,
      (categoryWeight.get(keyword.category) || 0) + weight
    );
  }

  const groups: RelatedSkillGroup[] = [];

  for (const [category, weight] of [...categoryWeight.entries()].sort(
    (a, b) => b[1] - a[1]
  )) {
    // Offer suggestions in proportion to how much the job leans on this area.
    // A JD that mentions AI twice in passing should not hand a backend
    // candidate a dozen ML frameworks to claim.
    const budget = Math.max(3, Math.min(maxPerCategory, weight * 2));
    const fromJd = analysis.keywords
      .filter((k) => k.category === category)
      .map((k) => k.term);

    const suggestions: string[] = [];
    const seen = new Set(fromJd.map((t) => t.toLowerCase()));

    // Co-occurring skills for the terms this JD actually names come first —
    // they are the most defensible additions.
    for (const term of fromJd) {
      for (const partner of CO_OCCURRING[term] || []) {
        const key = partner.toLowerCase();
        if (seen.has(key) || jdTerms.has(key)) continue;
        seen.add(key);
        suggestions.push(partner);
      }
    }

    // Then other members of the same lexicon category.
    for (const entry of LEXICON) {
      if (entry.category !== category) continue;
      const key = entry.canonical.toLowerCase();
      if (seen.has(key) || jdTerms.has(key)) continue;
      seen.add(key);
      suggestions.push(entry.canonical);
    }

    groups.push({
      category,
      fromJd,
      suggestions: suggestions.slice(0, budget),
    });
  }

  return groups;
}

/** Renders the palette for the prompt. */
export function renderRelatedSkillGroups(groups: RelatedSkillGroup[]): string {
  if (groups.length === 0) return "";

  const body = groups
    .map((group) => {
      const lines = [`${group.category}`];
      if (group.fromJd.length) {
        lines.push(`  From the JD (must appear): ${group.fromJd.join(", ")}`);
      }
      if (group.suggestions.length) {
        lines.push(`  Related, draw on as needed: ${group.suggestions.join(", ")}`);
      }
      return lines.join("\n");
    })
    .join("\n");

  return `SKILL PALETTE (per category)
Use this to build a full Skills section. Everything under "From the JD" is
required. The "Related" terms are credible neighbours of that same stack —
include the ones this candidate's roles would genuinely have involved, and skip
any that do not fit their history. You may also add skills not listed here if
they fit the candidate's background and this job.
${body}`;
}
