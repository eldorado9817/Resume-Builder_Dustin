import { DomainTag } from "@/lib/ats/keywords";

/**
 * Industry vocabulary, selected per job description.
 *
 * This used to live in the static system prompt, which meant a healthcare
 * vocabulary was forced onto every resume regardless of the target job — that
 * dilutes the keywords the ATS is actually scanning for and reads as off-topic
 * to a recruiter. It now ships in the user message, chosen by the domain the JD
 * signals, and is omitted entirely when the JD signals no particular industry.
 *
 * It is also deliberately kept out of the cached system prefix: cache hits
 * depend on a byte-stable prefix, so per-request content belongs after it.
 */
const VOCABULARY: Record<DomainTag, Record<string, string[]>> = {
  healthcare: {
    "Interoperability & Standards": [
      "HL7 v2",
      "FHIR R4",
      "C-CDA",
      "SMART on FHIR",
      "Clinical Data Exchange",
      "Interoperability",
    ],
    "Clinical Systems": [
      "EHR/EMR Systems",
      "Epic",
      "Cerner",
      "Clinical Workflows",
      "Longitudinal Patient Records",
      "Care Coordination",
      "Clinical Decision Support",
    ],
    "Compliance & Security": [
      "HIPAA Compliance",
      "PHI/PII Handling",
      "Audit Logging",
      "Role-Based Access Control",
      "Encryption at Rest and in Transit",
      "SOC 2",
    ],
    "Claims & Revenue Cycle": [
      "Claims Processing",
      "Eligibility and Benefits",
      "Prior Authorization",
      "Claims Adjudication",
      "Revenue Cycle Management",
    ],
    "Digital Health": [
      "Telehealth",
      "Virtual Care",
      "Patient Engagement",
      "Remote Care",
      "Patient-Facing Applications",
    ],
  },
  fintech: {
    "Payments & Transactions": [
      "Payment Processing",
      "Payment Orchestration",
      "Authorization, Capture, Settlement",
      "Payment Gateways",
      "ACH/SEPA/SWIFT",
      "Real-Time Payments",
      "Idempotent Payments",
      "Reconciliation",
    ],
    "Compliance & Security": [
      "PCI DSS Compliance",
      "PSD2",
      "Strong Customer Authentication",
      "Tokenization",
      "Audit Trails",
      "Financial Data Security",
    ],
    "Banking Systems": [
      "Core Banking Systems",
      "Ledger Systems",
      "Double-Entry Accounting",
      "Clearing and Settlement",
      "Fee Calculation Engines",
    ],
    "Fraud & Risk": [
      "Fraud Detection",
      "Risk Scoring",
      "Transaction Monitoring",
      "Anomaly Detection",
      "Chargebacks",
      "AML",
      "KYC",
    ],
    "Platform Engineering": [
      "Distributed Transactions",
      "Idempotency",
      "Exactly-Once Processing",
      "High-Throughput Systems",
      "Low-Latency Systems",
    ],
  },
  ecommerce: {
    "Core Platform": [
      "Product Catalog",
      "SKU Management",
      "Inventory Management",
      "Pricing Engine",
      "Promotions and Discounts",
      "Cart and Checkout",
      "Order Management System",
      "Fulfillment",
    ],
    "Checkout & Conversion": [
      "Checkout Optimization",
      "Payment Orchestration",
      "Conversion Rate Optimization",
      "Abandoned Cart Recovery",
      "Multi-Currency Payments",
    ],
    "Merchandising & Discovery": [
      "Search and Discovery",
      "Product Recommendations",
      "Personalization",
      "Merchandising Rules",
      "A/B Testing",
    ],
    "Fulfillment & Logistics": [
      "Warehouse Management Systems",
      "Carrier Integrations",
      "Order Routing",
      "Split Shipments",
      "Reverse Logistics",
    ],
    "Scale & Analytics": [
      "High-Traffic Systems",
      "Peak Traffic Handling",
      "Clickstream Data",
      "Behavioral Analytics",
      "Customer Retention",
    ],
  },
};

/**
 * Returns the industry vocabulary block for a JD, or an empty string when the
 * JD does not clearly belong to one of the supported industries.
 */
export function industryVocabularyBlock(domain: DomainTag | null): string {
  if (!domain) return "";
  const groups = VOCABULARY[domain];
  const body = Object.entries(groups)
    .map(([group, terms]) => `${group}: ${terms.join(", ")}`)
    .join("\n");

  return `INDUSTRY VOCABULARY (${domain.toUpperCase()})
This job description is in the ${domain} space. Where it is truthful for the
candidate's actual roles, prefer this industry's terminology so the resume
speaks the reader's language. Use only what fits the work described; do not
bolt on terms the candidate's history cannot support.
${body}`;
}
