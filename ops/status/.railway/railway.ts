// Railway's settings for the status page: one service, built from the Dockerfile here, with a
// health check, and the volume that holds Gatus's SQLite file. Production deploys from this
// repository: the branch main and the root directory ops/status. Once the watch path below is
// applied, a push deploys it only when it changes a file under ops/status.
//
// Staging has no repository, is deployed with `railway up`, and has a larger volume. Plan there,
// and never apply: README.md says why.
//
// Railway does not read this file on a deploy. From ops/status, `railway config plan` shows what
// differs from the linked project, and `railway config apply` changes it (README.md). The CLI
// acts on the linked project, staging or production; the project name below is only a label.
//
// Variables are not managed here: they are secrets, set on the service. Railway's configuration
// cannot register a custom domain; it is added in the dashboard.
import { defineRailway, github, project, service, volume } from "railway/iac"

export default defineRailway(() => {
  // Railway plans a missing region or size as a destructive change, so both are stated. Railway
  // can grow a volume and cannot make one smaller: on a project whose volume is larger, the plan
  // marks the size as destructive, and it must not be applied. README.md has the growth measured
  // on staging.
  const data = volume("gatus-volume", { region: "us-east4-eqdc4a", sizeMB: 5000 })
  const gatus = service("gatus", {
    // Without the source here, a plan on a service that deploys from the repository removes it.
    // Watch patterns are written from the repository's root, whatever the root directory.
    source: github("CoBuilders-xyz/safenet-staking", {
      branch: "main",
      rootDirectory: "/ops/status",
    }),
    // The path is stated with the builder: on staging, Railway kept the builder only then.
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "Dockerfile",
      watchPatterns: ["/ops/status/**"],
    },
    // A deploy goes live only once Gatus answers /health with a 2xx, within 60 seconds.
    healthcheck: "/health",
    healthcheckTimeout: 60,
    volumeMounts: { "/data": data },
  })

  return project("safenet-status", {
    variables: { managed: false },
    resources: [gatus, data],
  })
})
