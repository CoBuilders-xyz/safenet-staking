// Railway's settings for the status page: one service with a health check, and the volume that
// holds Gatus's SQLite file. Railway builds with the Dockerfile it finds here. The builder is
// not stated: on staging, Railway kept reporting RAILPACK after an apply set DOCKERFILE, so every
// plan showed the same change again.
//
// Railway does not read this file on a deploy. From ops/status, `railway config plan` shows what
// differs from the linked project, and `railway config apply` changes it (README.md). The CLI
// acts on the linked project, staging or production; the project name below is only a label.
//
// Variables are not managed here: they are secrets, set on the service. Railway's configuration
// cannot register a custom domain; it is added in the dashboard.
import { defineRailway, project, service, volume } from "railway/iac"

export default defineRailway(() => {
  // Railway plans a missing region or size as a destructive change, so both are stated.
  const data = volume("gatus-volume", { region: "us-east4-eqdc4a", sizeMB: 50000 })
  const gatus = service("gatus", {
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
