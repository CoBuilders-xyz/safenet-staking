// Railway's settings for the status page: one service, built from the Dockerfile here, with a
// health check, and the volume that holds Gatus's SQLite file.
//
// Railway does not read this file on a deploy. From ops/status, `railway config plan` shows what
// differs from the linked project, and `railway config apply` changes it (README.md). The CLI
// acts on the linked project, staging or production; the project name below is only a label.
//
// Variables are not managed here: they are secrets, set on the service. Railway's configuration
// cannot register a custom domain; it is added in the dashboard.
import { defineRailway, project, service, volume } from "railway/iac"

export default defineRailway(() => {
  // Railway plans a missing region or size as a destructive change, so both are stated. Railway
  // can grow a volume and cannot make one smaller: on a project whose volume is larger, the plan
  // marks the size as destructive, and it must not be applied. README.md has the growth measured
  // on staging.
  const data = volume("gatus-volume", { region: "us-east4-eqdc4a", sizeMB: 1000 })
  const gatus = service("gatus", {
    // The path is stated with the builder: on staging, Railway kept the builder only then.
    build: { builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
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
