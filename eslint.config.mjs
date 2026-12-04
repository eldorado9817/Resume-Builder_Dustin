import nextVitals from "eslint-config-next/core-web-vitals";

const config = [
  ...nextVitals,
  {
    ignores: [".next/**", "node_modules/**", ".cache/**", "resume/**", "_backup_before_legacy_port/**", "next-env.d.ts"],
  },
];

export default config;
