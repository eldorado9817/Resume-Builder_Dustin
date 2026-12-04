/**
 * Canonical skill lexicon used to recognise real, ATS-relevant keywords in a
 * job description.
 *
 * Each entry maps a canonical term to the surface forms it can appear as, so
 * "K8s", "k8s" and "Kubernetes" all count as the same keyword. Only the
 * canonical form is printed in the resume, which keeps the Skills section
 * readable while still matching however the JD happened to spell it.
 */
export type SkillCategory =
  | "Languages"
  | "Backend"
  | "Frontend"
  | "Cloud & DevOps"
  | "Data"
  | "AI & ML"
  | "Testing & Quality"
  | "Practices"
  | "Tools"
  | "Security & Compliance"
  | "Domain";

export interface LexiconEntry {
  canonical: string;
  aliases: string[];
  category: SkillCategory;
}

/** canonical -> [category, ...aliases] */
const RAW: Record<string, [SkillCategory, ...string[]]> = {
  // ---- Languages ----
  JavaScript: ["Languages", "js", "ecmascript", "es6"],
  TypeScript: ["Languages", "ts"],
  Python: ["Languages", "python3"],
  Java: ["Languages"],
  Kotlin: ["Languages"],
  Go: ["Languages", "golang"],
  Rust: ["Languages"],
  "C#": ["Languages", "c sharp", "csharp"],
  "C++": ["Languages", "cpp", "c plus plus"],
  Ruby: ["Languages"],
  PHP: ["Languages"],
  Scala: ["Languages"],
  Swift: ["Languages"],
  "Objective-C": ["Languages", "objective c", "objc"],
  Elixir: ["Languages"],
  Perl: ["Languages"],
  MATLAB: ["Languages"],
  Bash: ["Languages", "shell scripting", "shell"],
  PowerShell: ["Languages"],
  SQL: ["Languages"],
  HTML: ["Languages", "html5"],
  CSS: ["Languages", "css3"],
  Sass: ["Languages", "scss"],

  // ---- Backend ----
  "Node.js": ["Backend", "node", "nodejs"],
  Express: ["Backend", "express.js", "expressjs"],
  NestJS: ["Backend", "nest.js"],
  Django: ["Backend"],
  Flask: ["Backend"],
  FastAPI: ["Backend", "fast api"],
  "Spring Boot": ["Backend", "springboot", "spring framework", "spring"],
  ".NET": ["Backend", "dotnet", ".net core", "asp.net"],
  "Ruby on Rails": ["Backend", "rails"],
  Laravel: ["Backend"],
  "REST APIs": [
    "Backend",
    "rest",
    "restful",
    "restful apis",
    "rest api",
    "restful services",
    "api development",
  ],
  GraphQL: ["Backend", "graph ql"],
  gRPC: ["Backend", "protocol buffers", "protobuf"],
  WebSockets: ["Backend", "websocket", "web sockets"],
  Microservices: [
    "Backend",
    "microservice",
    "microservice architecture",
    "microservices architecture",
  ],
  "Event-Driven Architecture": [
    "Backend",
    "event driven",
    "event-driven",
    "event driven architecture",
  ],
  "Distributed Systems": ["Backend", "distributed system", "distributed computing"],
  "API Design": ["Backend", "api architecture", "api gateway"],
  "System Design": ["Backend", "systems design"],
  Serverless: ["Backend"],
  "Message Queues": ["Backend", "message queue", "messaging", "pub/sub", "pubsub"],
  Kafka: ["Backend", "apache kafka"],
  RabbitMQ: ["Backend", "rabbit mq"],
  Celery: ["Backend"],
  OAuth: ["Backend", "oauth2", "oauth 2.0"],
  JWT: ["Backend", "json web token", "json web tokens"],
  SAML: ["Backend"],
  "OpenID Connect": ["Backend", "openid", "oidc"],

  // ---- Frontend ----
  React: ["Frontend", "react.js", "reactjs"],
  "Next.js": ["Frontend", "nextjs", "next js"],
  Angular: ["Frontend", "angularjs", "angular.js"],
  "Vue.js": ["Frontend", "vue", "vuejs"],
  Svelte: ["Frontend", "sveltekit"],
  Redux: ["Frontend", "redux toolkit"],
  "React Native": ["Frontend", "react-native"],
  Flutter: ["Frontend"],
  "Tailwind CSS": ["Frontend", "tailwind", "tailwindcss"],
  Webpack: ["Frontend"],
  Vite: ["Frontend"],
  "Responsive Design": ["Frontend", "responsive web design", "mobile-first"],
  Accessibility: ["Frontend", "a11y", "wcag", "section 508"],
  "Web Performance": ["Frontend", "core web vitals", "lighthouse"],
  "Micro Frontends": ["Frontend", "micro-frontend", "microfrontend"],

  // ---- Cloud & DevOps ----
  AWS: ["Cloud & DevOps", "amazon web services"],
  Azure: ["Cloud & DevOps", "microsoft azure"],
  GCP: ["Cloud & DevOps", "google cloud", "google cloud platform"],
  Kubernetes: ["Cloud & DevOps", "k8s", "eks", "aks", "gke"],
  Docker: ["Cloud & DevOps", "containers", "containerization", "containerisation"],
  Terraform: ["Cloud & DevOps"],
  Pulumi: ["Cloud & DevOps"],
  Ansible: ["Cloud & DevOps"],
  Helm: ["Cloud & DevOps"],
  "CI/CD": [
    "Cloud & DevOps",
    "ci cd",
    "cicd",
    "continuous integration",
    "continuous delivery",
    "continuous deployment",
  ],
  Jenkins: ["Cloud & DevOps"],
  "GitHub Actions": ["Cloud & DevOps", "github action"],
  GitLab: ["Cloud & DevOps", "gitlab ci"],
  CircleCI: ["Cloud & DevOps", "circle ci"],
  ArgoCD: ["Cloud & DevOps", "argo cd"],
  "AWS Lambda": ["Cloud & DevOps", "lambda"],
  EC2: ["Cloud & DevOps", "amazon ec2"],
  S3: ["Cloud & DevOps", "amazon s3"],
  "Infrastructure as Code": ["Cloud & DevOps", "iac"],
  Observability: ["Cloud & DevOps", "monitoring", "telemetry", "instrumentation"],
  Prometheus: ["Cloud & DevOps"],
  Grafana: ["Cloud & DevOps"],
  Datadog: ["Cloud & DevOps", "data dog"],
  "New Relic": ["Cloud & DevOps", "newrelic"],
  Splunk: ["Cloud & DevOps"],
  OpenTelemetry: ["Cloud & DevOps", "open telemetry", "otel"],
  "Site Reliability Engineering": ["Cloud & DevOps", "sre", "site reliability"],
  "High Availability": ["Cloud & DevOps", "fault tolerance", "fault-tolerant"],
  Scalability: ["Cloud & DevOps", "horizontal scaling", "auto-scaling", "autoscaling"],
  "Disaster Recovery": ["Cloud & DevOps", "business continuity"],
  "Load Balancing": ["Cloud & DevOps", "load balancer"],
  CDN: ["Cloud & DevOps", "cloudfront", "content delivery network"],
  Nginx: ["Cloud & DevOps"],
  Linux: ["Cloud & DevOps", "unix"],

  // ---- Data ----
  PostgreSQL: ["Data", "postgres"],
  MySQL: ["Data", "my sql"],
  "SQL Server": ["Data", "mssql", "microsoft sql server", "t-sql"],
  Oracle: ["Data", "oracle db", "pl/sql"],
  MongoDB: ["Data", "mongo"],
  Redis: ["Data"],
  DynamoDB: ["Data", "dynamo db"],
  Cassandra: ["Data", "apache cassandra"],
  Elasticsearch: ["Data", "elastic search", "opensearch", "elk"],
  Snowflake: ["Data"],
  Databricks: ["Data"],
  BigQuery: ["Data", "big query"],
  Redshift: ["Data", "amazon redshift"],
  Spark: ["Data", "apache spark", "pyspark"],
  Hadoop: ["Data"],
  Airflow: ["Data", "apache airflow"],
  dbt: ["Data", "data build tool"],
  ETL: ["Data", "etl pipelines", "elt", "data pipelines", "data pipeline"],
  "Data Modeling": ["Data", "data modelling", "schema design"],
  "Data Warehousing": ["Data", "data warehouse", "data lake", "lakehouse"],
  "Query Optimization": ["Data", "query optimisation", "query tuning", "indexing"],
  "Database Design": ["Data", "database architecture"],
  Caching: ["Data", "cache", "memcached"],

  // ---- AI & ML ----
  AI: ["AI & ML", "artificial intelligence"],
  "Machine Learning": ["AI & ML", "ml"],
  "Deep Learning": ["AI & ML", "neural networks"],
  PyTorch: ["AI & ML", "torch"],
  TensorFlow: ["AI & ML", "tensor flow"],
  "scikit-learn": ["AI & ML", "sklearn", "scikit learn"],
  LLMs: ["AI & ML", "llm", "large language model", "large language models"],
  RAG: ["AI & ML", "retrieval augmented generation", "retrieval-augmented generation"],
  "Vector Databases": [
    "AI & ML",
    "vector db",
    "pinecone",
    "weaviate",
    "pgvector",
    "embeddings",
  ],
  LangChain: ["AI & ML", "lang chain"],
  "Prompt Engineering": ["AI & ML", "prompting"],
  MLOps: ["AI & ML", "ml ops", "model deployment", "model serving"],
  "Feature Engineering": ["AI & ML"],
  "Model Training": ["AI & ML", "fine-tuning", "fine tuning"],
  NLP: ["AI & ML", "natural language processing"],
  "Computer Vision": ["AI & ML"],
  "GPU Computing": ["AI & ML", "cuda", "gpu"],
  "Inference Optimization": ["AI & ML", "model inference", "vllm", "triton"],

  // ---- Testing & Quality ----
  "Unit Testing": ["Testing & Quality", "unit tests"],
  "Integration Testing": ["Testing & Quality", "integration tests"],
  "End-to-End Testing": ["Testing & Quality", "e2e testing", "e2e tests"],
  Jest: ["Testing & Quality"],
  Pytest: ["Testing & Quality", "py.test"],
  JUnit: ["Testing & Quality"],
  Cypress: ["Testing & Quality"],
  Playwright: ["Testing & Quality"],
  Selenium: ["Testing & Quality"],
  TDD: ["Testing & Quality", "test driven development", "test-driven development"],
  "Code Review": ["Testing & Quality", "code reviews", "peer review"],
  "Performance Testing": ["Testing & Quality", "load testing", "stress testing"],

  // ---- Practices ----
  Agile: ["Practices", "agile methodology", "agile methodologies"],
  Scrum: ["Practices"],
  Kanban: ["Practices"],
  Git: ["Practices", "version control", "source control"],
  "Technical Leadership": ["Practices", "tech lead", "technical lead"],
  Mentoring: ["Practices", "mentorship", "coaching", "mentoring engineers"],
  "Cross-Functional Collaboration": [
    "Practices",
    "cross functional",
    "cross-functional",
    "cross functional teams",
  ],
  "Stakeholder Management": ["Practices", "stakeholders", "stakeholder communication"],
  "Technical Documentation": ["Practices", "documentation", "design docs"],
  "Architecture Design": ["Practices", "software architecture", "solution architecture"],
  "Incident Response": ["Practices", "on-call", "on call", "incident management", "mttr"],
  "Root Cause Analysis": ["Practices", "rca", "troubleshooting", "debugging"],
  "Capacity Planning": ["Practices"],

  // ---- Security & Compliance ----
  "Application Security": ["Security & Compliance", "appsec", "secure coding"],
  "Threat Modeling": ["Security & Compliance", "threat modelling"],
  Encryption: ["Security & Compliance", "tls", "ssl"],
  RBAC: [
    "Security & Compliance",
    "role based access control",
    "role-based access control",
  ],
  "Audit Logging": ["Security & Compliance", "audit trail", "audit trails"],
  "SOC 2": ["Security & Compliance", "soc2", "soc ii"],
  "HIPAA Compliance": ["Security & Compliance", "hipaa"],
  "PCI DSS": ["Security & Compliance", "pci", "pci-dss"],
  GDPR: ["Security & Compliance"],
  "Penetration Testing": ["Security & Compliance", "pen testing", "pentest"],
  "Zero Trust": ["Security & Compliance", "zero-trust"],

  // ---- Domain ----
  FHIR: ["Domain", "fhir r4", "smart on fhir", "hl7 fhir"],
  HL7: ["Domain", "hl7 v2"],
  "EHR/EMR Systems": [
    "Domain",
    "ehr",
    "emr",
    "electronic health record",
    "electronic medical record",
  ],
  Epic: ["Domain", "epic systems", "mychart"],
  Cerner: ["Domain", "oracle health"],
  "Clinical Workflows": ["Domain", "clinical workflow", "care coordination"],
  Interoperability: ["Domain", "health information exchange", "hie"],
  "Claims Processing": ["Domain", "claims adjudication", "claims"],
  "Revenue Cycle Management": ["Domain", "rcm", "revenue cycle"],
  Telehealth: ["Domain", "telemedicine", "virtual care"],
  "Payment Processing": ["Domain", "payments", "payment gateway", "payment gateways"],
  "Payment Orchestration": ["Domain", "payment rails"],
  "Fraud Detection": ["Domain", "fraud prevention", "risk scoring"],
  "Ledger Systems": ["Domain", "double-entry", "double entry accounting", "general ledger"],
  KYC: ["Domain", "know your customer"],
  AML: ["Domain", "anti-money laundering", "anti money laundering"],
  ACH: ["Domain", "sepa", "swift", "wire transfer"],
  "Real-Time Payments": ["Domain", "rtp", "instant payments"],
  "Order Management": ["Domain", "oms", "order lifecycle"],
  "Inventory Management": ["Domain", "inventory"],
  "Checkout Optimization": ["Domain", "cart and checkout", "checkout flow"],
  Personalization: ["Domain", "recommendations", "recommendation engine"],
  "A/B Testing": ["Domain", "a/b tests", "experimentation", "split testing"],
  "Marketplace Platforms": ["Domain", "marketplace", "third-party sellers"],
};

export const LEXICON: LexiconEntry[] = Object.entries(RAW).map(
  ([canonical, [category, ...aliases]]) => ({ canonical, category, aliases })
);

/**
 * Phrases that look like skills to a naive extractor but carry no ATS weight —
 * the boilerplate recruiters paste into every posting.
 */
export const NOISE_PHRASES = new Set<string>(
  [
    "fast paced environment",
    "fast-paced environment",
    "equal opportunity employer",
    "competitive salary",
    "health insurance",
    "paid time off",
    "dental vision",
    "remote work",
    "work life balance",
    "team player",
    "self starter",
    "self-starter",
    "detail oriented",
    "detail-oriented",
    "excellent communication",
    "communication skills",
    "problem solving skills",
    "bachelor degree",
    "bachelors degree",
    "computer science",
    "years of experience",
    "nice to have",
    "must have",
    "the ideal candidate",
    "about the role",
    "about us",
    "our mission",
    "united states",
    "full time",
    "full-time",
  ].map((s) => s.toLowerCase())
);
