/**
 * Phase 7.PS-HO-RUNTIME — Probe deployed Vercel Production runtime (no local .env).
 */

import { execFileSync } from "node:child_process"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { GrowthProviderRuntimeDiagnosticsSnapshot } from "@/lib/growth/qa/growth-provider-runtime-diagnostics"
import { growthCronApiPath } from "@/lib/growth/runtime/cron-telemetry-types"

export const GROWTH_PROVIDER_DEPLOYED_RUNTIME_PROBE_QA_MARKER =
  "growth-provider-deployed-runtime-probe-7-ps-ho-runtime-v1" as const

const RUNTIME_DIAGNOSTICS_CRON_ROUTE = growthCronApiPath("growth-provider-runtime-diagnostics")
const PDL_TEST_LOOKUP_CRON_ROUTE = growthCronApiPath("growth-pdl-test-lookup-run")
const EMAIL_DISCOVERY_CERT_CRON_ROUTE = growthCronApiPath("growth-email-discovery-cert-run")

export type GrowthProviderDeployedRuntimeProbeResult =
  | {
      ok: true
      probed: true
      base_url: string
      auth_method: string | null
      probe_channel: "http" | "vercel_cron_telemetry"
      diagnostics: GrowthProviderRuntimeDiagnosticsSnapshot
      http_status: number | null
    }
  | {
      ok: false
      probed: boolean
      base_url: string | null
      http_status: number | null
      error: string
      detail?: string
      probe_channel?: "http" | "vercel_cron_telemetry" | null
    }

function trimUrl(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/\/$/, "")
  return trimmed.startsWith("http") ? trimmed : null
}

export function resolveGrowthDeployedRuntimeBaseUrl(input?: {
  explicit_url?: string | null
  env?: NodeJS.ProcessEnv
}): string | null {
  const env = input?.env ?? process.env
  return (
    trimUrl(input?.explicit_url ?? undefined) ||
    trimUrl(env.GROWTH_PROVIDER_RUNTIME_DIAGNOSTICS_URL) ||
    trimUrl(env.GROWTH_ENGINE_PUBLIC_BASE_URL) ||
    trimUrl(env.NEXT_PUBLIC_SITE_URL) ||
    trimUrl(env.NEXT_PUBLIC_APP_URL) ||
    trimUrl(env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined) ||
    "https://access.equipops.app"
  )
}

export function resolveGrowthDeployedRuntimeCronSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = (env.CRON_SECRET ?? env.GROWTH_PROVIDER_RUNTIME_CRON_SECRET ?? "").trim()
  return secret.length > 0 ? secret : null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function triggerVercelCron(cronPath: string): void {
  execFileSync("vercel", ["crons", "run", cronPath], {
    cwd: process.cwd(),
    stdio: "pipe",
    timeout: 120_000,
    encoding: "utf8",
  })
}

export async function fetchLatestCronTelemetryRun(input: {
  admin: SupabaseClient
  cron_route: string
  started_after: string
  poll_timeout_ms?: number
}): Promise<{ run_id: string | null; metadata: Record<string, unknown> | null }> {
  const deadline = Date.now() + (input.poll_timeout_ms ?? 90_000)
  while (Date.now() < deadline) {
    const { data, error } = await input.admin
      .schema("growth")
      .from("cron_execution_runs")
      .select("id, metadata, started_at, ok")
      .eq("cron_route", input.cron_route)
      .eq("ok", true)
      .gte("started_at", input.started_after)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!error && data?.metadata && typeof data.metadata === "object") {
      return {
        run_id: typeof data.id === "string" ? data.id : null,
        metadata: data.metadata as Record<string, unknown>,
      }
    }
    await sleep(2_000)
  }
  return { run_id: null, metadata: null }
}

async function fetchCronTelemetryMetadata(input: {
  admin: SupabaseClient
  cron_route: string
  started_after: string
  poll_timeout_ms?: number
}): Promise<Record<string, unknown> | null> {
  const latest = await fetchLatestCronTelemetryRun(input)
  return latest.metadata
}

function diagnosticsFromCronMetadata(
  metadata: Record<string, unknown>,
): GrowthProviderRuntimeDiagnosticsSnapshot | null {
  const direct = metadata.diagnostics
  if (direct && typeof direct === "object") {
    return direct as GrowthProviderRuntimeDiagnosticsSnapshot
  }
  const nested = metadata.cert_result
  if (nested && typeof nested === "object") {
    const provider = (nested as { provider_snapshot?: unknown }).provider_snapshot
    if (provider && typeof provider === "object") {
      return provider as GrowthProviderRuntimeDiagnosticsSnapshot
    }
  }
  return null
}

async function probeDeployedGrowthProviderRuntimeViaVercelCron(input: {
  base_url: string
  admin: SupabaseClient
}): Promise<GrowthProviderDeployedRuntimeProbeResult> {
  const started_after = new Date().toISOString()
  try {
    triggerVercelCron(RUNTIME_DIAGNOSTICS_CRON_ROUTE)
  } catch (e) {
    return {
      ok: false,
      probed: false,
      base_url: input.base_url,
      http_status: null,
      probe_channel: "vercel_cron_telemetry",
      error: "vercel_cron_trigger_failed",
      detail: e instanceof Error ? e.message : String(e),
    }
  }

  const metadata = await fetchCronTelemetryMetadata({
    admin: input.admin,
    cron_route: RUNTIME_DIAGNOSTICS_CRON_ROUTE,
    started_after,
  })

  if (!metadata) {
    return {
      ok: false,
      probed: true,
      base_url: input.base_url,
      http_status: null,
      probe_channel: "vercel_cron_telemetry",
      error: "vercel_cron_telemetry_timeout",
      detail:
        "Triggered /api/cron/growth-provider-runtime-diagnostics but no ok telemetry row appeared within poll window.",
    }
  }

  const diagnostics = diagnosticsFromCronMetadata(metadata)
  if (!diagnostics) {
    return {
      ok: false,
      probed: true,
      base_url: input.base_url,
      http_status: null,
      probe_channel: "vercel_cron_telemetry",
      error: "vercel_cron_telemetry_invalid_payload",
      detail: "Cron telemetry metadata missing diagnostics snapshot.",
    }
  }

  return {
    ok: true,
    probed: true,
    base_url: input.base_url,
    auth_method: "vercel_cron",
    probe_channel: "vercel_cron_telemetry",
    diagnostics,
    http_status: null,
  }
}

async function probeDeployedGrowthProviderRuntimeViaHttp(input: {
  base_url: string
  cron_secret: string
  fetch_impl?: typeof fetch
}): Promise<GrowthProviderDeployedRuntimeProbeResult> {
  const url = `${input.base_url}/api/platform/growth/providers/runtime-diagnostics`
  const fetchFn = input.fetch_impl ?? fetch

  try {
    const response = await fetchFn(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${input.cron_secret}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    })

    const raw = await response.text()
    if (!response.ok) {
      return {
        ok: false,
        probed: true,
        base_url: input.base_url,
        http_status: response.status,
        probe_channel: "http",
        error:
          response.status === 404
            ? "deployed_endpoint_not_found"
            : response.status === 401
              ? "deployed_auth_failed"
              : "deployed_probe_http_error",
        detail: raw.slice(0, 500),
      }
    }

    const body = JSON.parse(raw) as {
      ok?: boolean
      auth_method?: string
      diagnostics?: GrowthProviderRuntimeDiagnosticsSnapshot
    }

    if (!body.diagnostics) {
      return {
        ok: false,
        probed: true,
        base_url: input.base_url,
        http_status: response.status,
        probe_channel: "http",
        error: "deployed_probe_invalid_payload",
        detail: raw.slice(0, 500),
      }
    }

    return {
      ok: true,
      probed: true,
      base_url: input.base_url,
      auth_method: body.auth_method ?? null,
      probe_channel: "http",
      diagnostics: body.diagnostics,
      http_status: response.status,
    }
  } catch (e) {
    return {
      ok: false,
      probed: true,
      base_url: input.base_url,
      http_status: null,
      probe_channel: "http",
      error: "deployed_probe_network_error",
      detail: e instanceof Error ? e.message : String(e),
    }
  }
}

export async function probeDeployedGrowthProviderRuntime(input?: {
  base_url?: string | null
  cron_secret?: string | null
  fetch_impl?: typeof fetch
  /** Service-role client for vercel crons run + cron_execution_runs telemetry fallback. */
  admin?: SupabaseClient | null
}): Promise<GrowthProviderDeployedRuntimeProbeResult> {
  const base_url = resolveGrowthDeployedRuntimeBaseUrl({ explicit_url: input?.base_url ?? null })
  if (!base_url) {
    return {
      ok: false,
      probed: false,
      base_url: null,
      http_status: null,
      error: "deployed_base_url_unconfigured",
      detail:
        "Set GROWTH_PROVIDER_RUNTIME_DIAGNOSTICS_URL or GROWTH_ENGINE_PUBLIC_BASE_URL (or pass base_url).",
    }
  }

  const cron_secret = (input?.cron_secret ?? resolveGrowthDeployedRuntimeCronSecret() ?? "").trim()
  if (cron_secret) {
    const http_probe = await probeDeployedGrowthProviderRuntimeViaHttp({
      base_url,
      cron_secret,
      fetch_impl: input?.fetch_impl,
    })
    if (http_probe.ok) return http_probe
    if (!input?.admin) return http_probe
  }

  if (input?.admin) {
    return probeDeployedGrowthProviderRuntimeViaVercelCron({
      base_url,
      admin: input.admin,
    })
  }

  return {
    ok: false,
    probed: false,
    base_url,
    http_status: null,
    error: "cron_secret_unavailable_for_probe",
    detail:
      "Set CRON_SECRET in cert runner shell, or bootstrap Supabase service role so vercel crons run telemetry fallback can execute.",
  }
}

export async function runDeployedEmailDiscoveryCert(input: {
  base_url: string
  cron_secret?: string | null
  company_id: string
  person_id: string
  fetch_impl?: typeof fetch
  admin?: SupabaseClient | null
}): Promise<{
  ok: boolean
  http_status: number | null
  error: string | null
  body: Record<string, unknown> | null
  channel: "http" | "vercel_cron_telemetry"
  cron_telemetry_run_id: string | null
  provider_config_source: "deployed_runtime"
}> {
  const cron_secret = (input.cron_secret ?? resolveGrowthDeployedRuntimeCronSecret() ?? "").trim()

  if (cron_secret) {
    const url = `${input.base_url.replace(/\/$/, "")}/api/platform/growth/email-discovery/cert-run`
    const fetchFn = input.fetch_impl ?? fetch
    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cron_secret}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          company_id: input.company_id,
          person_id: input.person_id,
          promote: true,
        }),
        signal: AbortSignal.timeout(120_000),
      })
      const raw = await response.text()
      let body: Record<string, unknown> | null = null
      try {
        body = JSON.parse(raw) as Record<string, unknown>
      } catch {
        body = { raw: raw.slice(0, 500) }
      }
      if (response.ok) {
        return {
          ok: true,
          http_status: response.status,
          error: null,
          body,
          channel: "http",
          cron_telemetry_run_id: null,
          provider_config_source: "deployed_runtime",
        }
      }
      if (!input.admin) {
        return {
          ok: false,
          http_status: response.status,
          error: String(body?.error ?? "email_discovery_cert_run_failed"),
          body,
          channel: "http",
          cron_telemetry_run_id: null,
          provider_config_source: "deployed_runtime",
        }
      }
    } catch (e) {
      if (!input.admin) {
        return {
          ok: false,
          http_status: null,
          error: e instanceof Error ? e.message : String(e),
          body: null,
          channel: "http",
          cron_telemetry_run_id: null,
          provider_config_source: "deployed_runtime",
        }
      }
    }
  }

  if (!input.admin) {
    return {
      ok: false,
      http_status: null,
      error: "cron_secret_unavailable_for_email_discovery_cert",
      body: null,
      channel: "http",
      cron_telemetry_run_id: null,
      provider_config_source: "deployed_runtime",
    }
  }

  const started_after = new Date().toISOString()
  try {
    triggerVercelCron(EMAIL_DISCOVERY_CERT_CRON_ROUTE)
  } catch (e) {
    return {
      ok: false,
      http_status: null,
      error: "vercel_cron_email_discovery_trigger_failed",
      body: { detail: e instanceof Error ? e.message : String(e) },
      channel: "vercel_cron_telemetry",
      cron_telemetry_run_id: null,
      provider_config_source: "deployed_runtime",
    }
  }

  const telemetry = await fetchLatestCronTelemetryRun({
    admin: input.admin,
    cron_route: EMAIL_DISCOVERY_CERT_CRON_ROUTE,
    started_after,
    poll_timeout_ms: 120_000,
  })

  if (!telemetry.metadata?.cert_result || typeof telemetry.metadata.cert_result !== "object") {
    return {
      ok: false,
      http_status: null,
      error: "vercel_cron_email_discovery_telemetry_timeout",
      body: null,
      channel: "vercel_cron_telemetry",
      cron_telemetry_run_id: telemetry.run_id,
      provider_config_source: "deployed_runtime",
    }
  }

  const cert_result = telemetry.metadata.cert_result as Record<string, unknown>
  return {
    ok: cert_result.ok === true,
    http_status: cert_result.ok === true ? 200 : 503,
    error: cert_result.ok === true ? null : String(cert_result.error ?? "email_discovery_cert_run_failed"),
    body: cert_result,
    channel: "vercel_cron_telemetry",
    cron_telemetry_run_id: telemetry.run_id,
    provider_config_source: "deployed_runtime",
  }
}

function parseDeployedPdlTestLookupPayload(body: Record<string, unknown> | null): {
  ok: boolean
  search_executable: boolean
  contacts_returned: number
  query_summary: string | null
  message: string | null
  sandbox_mode: boolean
  pdl_configured: boolean
  production_ready: boolean
} {
  const lookup =
    body?.lookup && typeof body.lookup === "object"
      ? (body.lookup as Record<string, unknown>)
      : null
  const provider_config =
    body?.provider_config && typeof body.provider_config === "object"
      ? (body.provider_config as Record<string, unknown>)
      : null
  const diagnostics =
    body?.diagnostics && typeof body.diagnostics === "object"
      ? (body.diagnostics as { loaders?: { isPdlApiConfigured?: boolean; pdl_sandbox_enabled?: boolean } })
      : null

  const contacts_returned =
    typeof lookup?.contacts_returned === "number" ? lookup.contacts_returned : 0
  const query_summary =
    typeof lookup?.query_summary === "string" ? lookup.query_summary : null
  const message = typeof lookup?.message === "string" ? lookup.message : null
  const pdl_configured =
    provider_config?.pdl_configured === true ||
    diagnostics?.loaders?.isPdlApiConfigured === true
  const env_sandbox_mode =
    provider_config?.env_sandbox_mode === true ||
    diagnostics?.loaders?.pdl_sandbox_enabled === true
  const effective_sandbox_mode =
    typeof lookup?.sandbox === "boolean"
      ? lookup.sandbox === true
      : provider_config?.effective_sandbox_mode === true || env_sandbox_mode
  const sandbox_mode = effective_sandbox_mode
  const blocked = new Set([
    "missing_api_key",
    "disabled",
    "missing_input",
    "not_configured",
    "not_executed",
  ])
  const search_executable = Boolean(query_summary && !blocked.has(query_summary))

  return {
    ok: body?.ok === true || contacts_returned > 0,
    search_executable,
    contacts_returned,
    query_summary,
    message,
    sandbox_mode,
    pdl_configured,
    production_ready:
      provider_config?.production_ready === true ||
      (pdl_configured && !effective_sandbox_mode),
  }
}

async function runDeployedPdlTestLookupViaVercelCron(input: {
  base_url: string
  admin: SupabaseClient
}): Promise<{
  ok: boolean
  http_status: number | null
  error: string | null
  channel: "vercel_cron_telemetry"
  search_executable: boolean
  contacts_returned: number
  query_summary: string | null
  message: string | null
  sandbox_mode: boolean
  pdl_configured: boolean
  production_ready: boolean
  body: Record<string, unknown> | null
}> {
  const started_after = new Date().toISOString()
  try {
    triggerVercelCron(PDL_TEST_LOOKUP_CRON_ROUTE)
  } catch (e) {
    return {
      ok: false,
      http_status: null,
      error: "vercel_cron_pdl_lookup_trigger_failed",
      channel: "vercel_cron_telemetry",
      search_executable: false,
      contacts_returned: 0,
      query_summary: null,
      message: null,
      sandbox_mode: false,
      pdl_configured: false,
      production_ready: false,
      body: { detail: e instanceof Error ? e.message : String(e) },
    }
  }

  const metadata = await fetchCronTelemetryMetadata({
    admin: input.admin,
    cron_route: PDL_TEST_LOOKUP_CRON_ROUTE,
    started_after,
    poll_timeout_ms: 120_000,
  })

  if (!metadata) {
    return {
      ok: false,
      http_status: null,
      error: "vercel_cron_pdl_lookup_telemetry_timeout",
      channel: "vercel_cron_telemetry",
      search_executable: false,
      contacts_returned: 0,
      query_summary: null,
      message: null,
      sandbox_mode: false,
      pdl_configured: false,
      production_ready: false,
      body: null,
    }
  }

  const parsed = parseDeployedPdlTestLookupPayload(metadata)
  return {
    ok: parsed.ok,
    http_status: parsed.ok ? 200 : 503,
    error: parsed.ok ? null : parsed.message,
    channel: "vercel_cron_telemetry",
    ...parsed,
    body: metadata,
  }
}

/** Phase 7.PS-IS — Single-company PDL test lookup on deployed runtime (no persistence). */
export async function runDeployedPdlTestLookup(input: {
  base_url: string
  cron_secret?: string | null
  company_name: string
  domain?: string | null
  limit?: number
  sandbox?: boolean
  fetch_impl?: typeof fetch
  admin?: SupabaseClient | null
  /** When true, never fall back to the fixed single-company PDL cron probe. */
  disallow_cron_fallback?: boolean
}): Promise<{
  ok: boolean
  http_status: number | null
  error: string | null
  channel: "http" | "vercel_cron_telemetry"
  search_executable: boolean
  contacts_returned: number
  query_summary: string | null
  message: string | null
  sandbox_mode: boolean
  pdl_configured: boolean
  production_ready: boolean
  body: Record<string, unknown> | null
}> {
  const cron_secret = (input.cron_secret ?? resolveGrowthDeployedRuntimeCronSecret() ?? "").trim()

  if (cron_secret) {
    const url = `${input.base_url.replace(/\/$/, "")}/api/platform/growth/providers/pdl-test-lookup`
    const fetchFn = input.fetch_impl ?? fetch

    try {
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cron_secret}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          company_name: input.company_name,
          domain: input.domain ?? null,
          limit: input.limit ?? 3,
          sandbox: input.sandbox === true,
        }),
        signal: AbortSignal.timeout(60_000),
      })

      const raw = await response.text()
      let body: Record<string, unknown> | null = null
      try {
        body = JSON.parse(raw) as Record<string, unknown>
      } catch {
        body = { raw: raw.slice(0, 500) }
      }

      const parsed = parseDeployedPdlTestLookupPayload(body)
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          http_status: response.status,
          error: String(body?.error ?? "pdl_test_lookup_unauthorized"),
          channel: "http",
          search_executable: false,
          contacts_returned: 0,
          query_summary: null,
          message: null,
          sandbox_mode: false,
          pdl_configured: false,
          production_ready: false,
          body,
        }
      }
      return {
        ok: response.ok && parsed.ok,
        http_status: response.status,
        error: response.ok ? null : String(body?.error ?? "pdl_test_lookup_failed"),
        channel: "http",
        ...parsed,
        body,
      }
    } catch (e) {
      const http_error = e instanceof Error ? e.message : String(e)
      if (!input.admin || input.disallow_cron_fallback) {
        return {
          ok: false,
          http_status: null,
          error: http_error,
          channel: "http",
          search_executable: false,
          contacts_returned: 0,
          query_summary: null,
          message: null,
          sandbox_mode: false,
          pdl_configured: false,
          production_ready: false,
          body: null,
        }
      }
    }
  }

  if (input.admin && !input.disallow_cron_fallback) {
    return runDeployedPdlTestLookupViaVercelCron({
      base_url: input.base_url,
      admin: input.admin,
    })
  }

  return {
    ok: false,
    http_status: null,
    error: "cron_secret_unavailable_for_pdl_test_lookup",
    channel: "http",
    search_executable: false,
    contacts_returned: 0,
    query_summary: null,
    message: null,
    sandbox_mode: false,
    pdl_configured: false,
    production_ready: false,
    body: null,
  }
}

/** Trigger deployed email-discovery cert cron (benchmark queue or default target). */
export async function runDeployedBenchmarkVerifiedEmailQueue(input: {
  admin: SupabaseClient
}): Promise<{ ok: boolean; error: string | null }> {
  try {
    triggerVercelCron(EMAIL_DISCOVERY_CERT_CRON_ROUTE)
    return { ok: true, error: null }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
