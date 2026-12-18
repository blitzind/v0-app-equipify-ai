"use client"

import { Fragment, useState, useRef, useMemo, useCallback, useEffect, type ReactNode } from "react"
import Link from "next/link"
import { BR_STACK_CLEAR_AIDEN } from "@/lib/layout/aiden-safe-area"
import { cn, looksLikeUuid } from "@/lib/utils"
import type { AdminInvoice, InvoiceStatus } from "@/lib/mock-data"
import { INVOICE_STATUS_BADGE_CLASSNAME } from "@/lib/invoices/invoice-status-badge-classes"
import { useInvoices } from "@/lib/quote-invoice-store"
import { useActiveOrganization } from "@/lib/active-organization-context"
import { useTenant } from "@/lib/tenant-store"
import {
  documentBrandingFromTenantWorkspace,
  type OrganizationDocumentBranding,
} from "@/lib/organization/document-branding"
import { OrganizationDocumentHeader } from "@/components/documents/organization-document-header"
import { useOrgArchivePermissions } from "@/lib/use-org-archive-permissions"
import { useOrgPermissions } from "@/lib/org-permissions-context"
import { RestrictedNotice } from "@/components/permissions/restricted-notice"
import type { updateOrgInvoice } from "@/lib/org-quotes-invoices/repository"
import {
  buildInvoiceTextualDetailFallback,
  filterLineItemsForDisplay,
  stableCanonicalLineItemsKey,
  type QuoteInvoiceLineItem,
} from "@/lib/org-quotes-invoices/map"
import type { CatalogListItemRow } from "@/lib/catalog/catalog-line-snapshots"
import { buildQuoteInvoiceLineSnapshot } from "@/lib/catalog/catalog-line-snapshots"
import { AddFromCatalogDialog } from "@/components/catalog/add-from-catalog-dialog"
import { getWorkOrderDisplay } from "@/lib/work-orders/display"
import { buildInvoiceServiceTimeline } from "@/lib/lifecycle/service-timeline"
import { ServiceLifecycleTimeline } from "@/components/lifecycle/service-lifecycle-timeline"
import { RecentCommunicationsCard } from "@/components/communications/recent-communications-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DRAWER_FIELD_CLASS,
  DRAWER_NESTED_CARD,
  DRAWER_STACKED_MODAL,
  NESTED_OVER_DRAWER_Z,
} from "@/components/detail-drawer"
import { cnDrawerTabButton } from "@/components/ui/tabs-chrome"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { CertificatePanel } from "@/components/certificates/certificate-panel"
import { InvoicePortalCertificatePanel } from "@/components/invoices/invoice-portal-certificate-panel"
import { InvoiceSourcePanel } from "@/components/invoices/invoice-source-panel"
import { DocumentAttachmentsPanel } from "@/components/attachments/document-attachments-panel"
import {
  formatAttachmentSize,
  listCertificateAttachmentsForWorkOrder,
  signedUrlForCertificateAttachment,
  type CertificateAttachment,
} from "@/lib/certificates/certificate-attachments"
import { createBrowserSupabaseClient } from "@/lib/supabase/client"
import { invoiceTermsCodeLabel } from "@/lib/billing/invoice-terms"
import { isValidEmail } from "@/lib/email/format"
import { buildInvoicePdfFilename } from "@/lib/invoices/invoice-pdf-filename"
import { formatTaxBasisLabel, formatTaxModeLabel } from "@/lib/billing/tax-framework"
import {
  formatPaymentMethodDb,
  mapUiPaymentMethodToDb,
  paymentAllocationUiLabel,
} from "@/lib/billing/invoice-payment-allocation"
import { buildInvoiceRevenueAccelerationInsights } from "@/lib/blitzpay/blitzpay-revenue-acceleration-insights"
import {
  invoiceGrandTotalDollarsDisplay,
  invoiceStoredSubtotalDollars,
  invoiceTaxDollars,
  invoiceTaxRowLabel,
  shouldShowInvoiceTaxRows,
} from "@/lib/billing/invoice-financial-display"
import {
  Mail, MessageSquare, Link2, Download, Save, CreditCard, CheckCircle2,
  Ban, Copy, Paperclip, FileSignature, StickyNote, ClipboardList,
  ChevronDown, X, Check, Pencil, Plus, Trash2, AlertTriangle, DollarSign,
  Sparkles, RefreshCw, ThumbsUp, ThumbsDown, ShieldAlert, Monitor, Tablet,
  Loader2,
  Clock,
  Printer,
  Smartphone, FileText, Settings, Eye, EyeOff, Building2, SlidersHorizontal,
  ExternalLink,
  Archive,
  History,
  RotateCcw,
  PackageSearch,
} from "lucide-react"

// ─── Types ────────────────────────────────────────────────────────────────────

type Tab = "info" | "payments" | "files" | "comments" | "work-orders" | "activity"
type PreviewDevice = "mobile" | "tablet" | "laptop" | "pdf"
type LineItem = QuoteInvoiceLineItem

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtDate(d: string) {
  if (!d) return "—"
  return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return "—"
  const d = new Date(iso.includes("T") ? iso : `${iso}T12:00:00`)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

function fmtCurrency(n: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(n)
}

function parseUsdToCents(raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  const n = Number(t.replace(/[^0-9.]/g, ""))
  if (!Number.isFinite(n)) return null
  return Math.round(n * 100)
}

function invoiceGrandTotalDollars(inv: AdminInvoice): number {
  return invoiceGrandTotalDollarsDisplay(inv)
}

function daysOverdue(dueDate: string): number {
  if (!dueDate) return 0
  const diff = Date.now() - new Date(dueDate).getTime()
  return Math.max(0, Math.floor(diff / 86_400_000))
}

function invoiceBillingAddressLine(invoice: AdminInvoice): string {
  return [
    invoice.billingAddressLine1,
    invoice.billingAddressLine2,
    [invoice.billingCity, invoice.billingState, invoice.billingPostalCode].filter(Boolean).join(" "),
    invoice.billingCountry,
  ]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(", ")
}

const ALL_STATUSES: InvoiceStatus[] = ["Draft", "Sent", "Unpaid", "Paid", "Overdue", "Void"]

// ─── AI mock generators ───────────────────────────────────────────────────────

function generatePaymentReminder(invoice: AdminInvoice, organizationName: string): string {
  const invoiceLabel = invoice.invoiceNumber?.trim() || "Invoice"
  const overdue = daysOverdue(invoice.dueDate)
  const tone = overdue > 30 ? "firm" : overdue > 14 ? "direct" : "friendly"
  const signOff = organizationName.trim() || "Your service team"
  if (tone === "friendly") {
    return `Subject: Friendly Payment Reminder — Invoice ${invoiceLabel}\n\nDear ${invoice.customerName},\n\nThis is a friendly reminder that Invoice ${invoiceLabel} for ${fmtCurrency(invoice.amount)} is due on ${fmtDate(invoice.dueDate)}.\n\nIf you have already arranged payment, please disregard this message. Otherwise, you can pay securely via the link in your original invoice email.\n\nThank you for your continued business.\n\nBest regards,\n${signOff}`
  }
  if (tone === "direct") {
    return `Subject: Payment Overdue — Invoice ${invoiceLabel} (${overdue} days)\n\nDear ${invoice.customerName},\n\nInvoice ${invoiceLabel} for ${fmtCurrency(invoice.amount)}, due on ${fmtDate(invoice.dueDate)}, remains outstanding after ${overdue} days.\n\nPlease arrange payment at your earliest convenience.\n\nThank you,\n${signOff}`
  }
  return `Subject: Final Notice — Invoice ${invoiceLabel} Now ${overdue} Days Overdue\n\nDear ${invoice.customerName},\n\nInvoice ${invoiceLabel} for ${fmtCurrency(invoice.amount)} is ${overdue} days past due. This is a final notice requesting immediate payment.\n\n${signOff}`
}

interface RiskResult {
  level: "low" | "medium" | "high"
  score: number
  text: string
  rows: { label: string; value: string }[]
}

function generateLatePayerRisk(invoice: AdminInvoice): RiskResult {
  const overdue = daysOverdue(invoice.dueDate)
  const idHash = invoice.id.split("").reduce((a, c) => a + c.charCodeAt(0), 0)
  const pastLateFactor = idHash % 3
  const baseScore = Math.min(95, 20 + overdue * 1.2 + pastLateFactor * 18)
  const score = Math.round(baseScore)
  const level: RiskResult["level"] = score >= 65 ? "high" : score >= 35 ? "medium" : "low"
  const levelText = {
    low: "This customer has a strong payment history with no significant risk indicators. Recommend a standard follow-up reminder.",
    medium: "This customer shows moderate late-payment signals. Consider proactive outreach and offer a payment plan if needed.",
    high: "High churn and non-payment risk. Immediate personal outreach is recommended. Consider requiring pre-payment for future work.",
  }[level]
  return {
    level, score, text: levelText,
    rows: [
      { label: "Risk score",          value: `${score} / 100` },
      { label: "Days overdue",        value: overdue > 0 ? `${overdue} days` : "Not yet overdue" },
      { label: "Prior late payments", value: pastLateFactor === 0 ? "None on record" : `${pastLateFactor} previous` },
      { label: "Recommended action",  value: level === "high" ? "Immediate call" : level === "medium" ? "Send reminder" : "Monitor" },
    ],
  }
}

// ─── AI Tools ─────────────────────────────────────────────────────────────────

const AI_BG     = "bg-[color:var(--ds-info-bg)]"
const AI_BORDER = "border-[color:var(--ds-info-border)]"
const AI_TEXT   = "text-[color:var(--ds-info-text)]"
const AI_SUBTLE = "text-[color:var(--ds-info-subtle)]"

function AIToolsPanel({
  invoice,
  organizationName,
  onApplyReminder,
}: {
  invoice: AdminInvoice
  organizationName: string
  onApplyReminder: (t: string) => void
}) {
  type AITool = "reminder" | "risk" | null
  const [activeTool, setActiveTool] = useState<AITool>(null)
  const [loading, setLoading]       = useState(false)
  const [reminder, setReminder]     = useState<string | null>(null)
  const [risk, setRisk]             = useState<RiskResult | null>(null)
  const [feedback, setFeedback]     = useState<"up" | "down" | null>(null)
  const [applied, setApplied]       = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function runTool(tool: AITool) {
    if (loading) return
    setActiveTool(tool); setLoading(true); setReminder(null); setRisk(null); setFeedback(null); setApplied(false)
    timerRef.current = setTimeout(() => {
      if (tool === "reminder") setReminder(generatePaymentReminder(invoice, organizationName))
      if (tool === "risk")     setRisk(generateLatePayerRisk(invoice))
      setLoading(false)
    }, 1700)
  }

  const RISK_COLORS: Record<RiskResult["level"], string> = {
    low:    "text-[color:var(--status-success)] bg-[color:var(--status-success)]/10 border-[color:var(--status-success)]/30",
    medium: "text-[color:var(--status-warning)] bg-[color:var(--status-warning)]/10 border-[color:var(--status-warning)]/30",
    high:   "text-destructive bg-destructive/10 border-destructive/30",
  }

  const tools = [
    { id: "reminder" as AITool, icon: <Mail className="w-3.5 h-3.5" />, label: "Draft Payment Reminder", sub: "Generate a tone-matched reminder email" },
    { id: "risk" as AITool, icon: <ShieldAlert className="w-3.5 h-3.5" />, label: "Late Payer Risk Alert", sub: "Analyse churn and non-payment risk signals" },
  ]

  const hasResult = !loading && (reminder !== null || risk !== null)

  return (
    <div className={cn("rounded-xl border overflow-hidden", AI_BG, AI_BORDER)}>
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="w-5 h-5 rounded bg-[color:var(--ds-info-subtle)] flex items-center justify-center shrink-0">
          <Sparkles className="w-2.5 h-2.5 text-white" />
        </div>
        <span className={cn("text-xs font-semibold", AI_TEXT)}>AI Tools</span>
        <span className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-bold tracking-wide uppercase ml-0.5 bg-[color:var(--ds-info-subtle)] text-white border-transparent">AI</span>
      </div>
      <div className={cn("grid grid-cols-1 gap-px border-t", AI_BORDER)}>
        {tools.map((t) => (
          <button key={t.id} type="button" onClick={() => runTool(t.id)} disabled={loading}
            className={cn("flex items-center gap-3 px-4 py-3 text-left transition-colors cursor-pointer hover:bg-[color:var(--ds-info-border)]/30 disabled:opacity-50 disabled:cursor-not-allowed", activeTool === t.id && hasResult && "bg-[color:var(--ds-info-border)]/20")}>
            <span className={cn("shrink-0 mt-0.5", AI_SUBTLE)}>{t.icon}</span>
            <span className="flex-1 min-w-0">
              <span className={cn("block text-xs font-semibold", AI_TEXT)}>{t.label}</span>
              <span className="block text-[10px] text-muted-foreground mt-0.5">{t.sub}</span>
            </span>
            {loading && activeTool === t.id
              ? <RefreshCw className={cn("w-3.5 h-3.5 shrink-0 animate-spin", AI_SUBTLE)} />
              : <ChevronDown className={cn("w-3.5 h-3.5 shrink-0 -rotate-90", AI_SUBTLE)} />}
          </button>
        ))}
      </div>
      {(loading || hasResult) && (
        <div className={cn("border-t px-4 py-3 space-y-3", AI_BORDER)}>
          {loading ? (
            <div className="space-y-2">
              <div className="h-2.5 rounded bg-[color:var(--ds-info-border)] animate-pulse w-full" />
              <div className="h-2.5 rounded bg-[color:var(--ds-info-border)] animate-pulse w-5/6" />
              <div className="h-2.5 rounded bg-[color:var(--ds-info-border)] animate-pulse w-3/4" />
            </div>
          ) : (
            <>
              {reminder !== null && (
                <>
                  <div className={cn("rounded-lg border p-3 space-y-1.5 bg-[color:var(--ds-info-border)]/10", AI_BORDER)}>
                    {reminder.split("\n").filter(Boolean).map((line, i) => (
                      <p key={i} className={cn("text-xs leading-relaxed", i === 0 && "font-semibold", AI_TEXT)}>{line}</p>
                    ))}
                  </div>
                  <Button size="sm" variant="outline"
                    className={cn("w-full text-xs gap-1.5 cursor-pointer border bg-transparent", AI_BORDER, AI_TEXT, "hover:bg-[color:var(--ds-info-border)]/30", applied && "opacity-60")}
                    onClick={() => { onApplyReminder(reminder); setApplied(true) }} disabled={applied}>
                    {applied ? <><Check className="w-3.5 h-3.5" /> Applied to Notes</> : <><Mail className="w-3.5 h-3.5" /> Apply to Notes</>}
                  </Button>
                </>
              )}
              {risk !== null && (
                <>
                  <div className="flex items-center gap-2">
                    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold", RISK_COLORS[risk.level])}>
                      <ShieldAlert className="w-3.5 h-3.5" />
                      {risk.level.charAt(0).toUpperCase() + risk.level.slice(1)} Risk — {risk.score}/100
                    </span>
                  </div>
                  <div className={cn("rounded-lg border p-3 bg-[color:var(--ds-info-border)]/10", AI_BORDER)}>
                    <p className={cn("text-xs leading-relaxed", AI_TEXT)}>{risk.text}</p>
                  </div>
                  <div className={cn("rounded-lg border divide-y overflow-hidden", AI_BORDER)}>
                    {risk.rows.map((row, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className={cn("text-[10px] font-medium opacity-70", AI_TEXT)}>{row.label}</span>
                        <span className={cn("text-[10px] font-semibold text-right", AI_TEXT)}>{row.value}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <div className={cn("flex items-center justify-between gap-2 pt-1 border-t", AI_BORDER)}>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => setFeedback("up")}
                    className={cn("p-1 rounded transition-colors cursor-pointer", feedback === "up" ? "text-[color:var(--ds-info-subtle)]" : "text-muted-foreground hover:text-[color:var(--ds-info-subtle)]")}>
                    <ThumbsUp className="w-3 h-3" />
                  </button>
                  <button type="button" onClick={() => setFeedback("down")}
                    className={cn("p-1 rounded transition-colors cursor-pointer", feedback === "down" ? "text-destructive" : "text-muted-foreground hover:text-destructive")}>
                    <ThumbsDown className="w-3 h-3" />
                  </button>
                  {feedback && <span className="text-[10px] text-muted-foreground ml-1">{feedback === "up" ? "Thanks!" : "We'll improve this."}</span>}
                </div>
                <button type="button" onClick={() => runTool(activeTool)} disabled={loading}
                  className={cn("inline-flex items-center gap-1 text-[10px] font-semibold cursor-pointer", AI_TEXT, "hover:underline disabled:opacity-40 transition-all")}>
                  <RefreshCw className={cn("w-2.5 h-2.5", loading && "animate-spin")} /> Regenerate
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Invoice Preview ──────────────────────────────────────────────────────────

interface DisplaySettings {
  showLineItems: boolean
  showLineItemNames: boolean
  showLineItemDescriptions: boolean
  showSku: boolean
  showQty: boolean
  showUnitPrice: boolean
  showTax: boolean
  showTotalPrice: boolean
  showSubtotal: boolean
  showTotalTax: boolean
  showServiceAddress: boolean
  showCustomerPhone: boolean
  showCustomerEmail: boolean
  showServiceTitle: boolean
  showServiceLocation: boolean
  showTeamMembers: boolean
  showServiceDate: boolean
  showInvoiceCreator: boolean
  showNotesBelow: boolean
  showBlankFields: boolean
  customTitle: string
  paymentTerms: string
  invoiceTheme: "default" | "minimal" | "bold"
}

const DEFAULT_SETTINGS: DisplaySettings = {
  showLineItems: true,
  showLineItemNames: true,
  showLineItemDescriptions: true,
  showSku: false,
  showQty: true,
  showUnitPrice: true,
  showTax: true,
  showTotalPrice: true,
  showSubtotal: true,
  showTotalTax: true,
  showServiceAddress: true,
  showCustomerPhone: true,
  showCustomerEmail: true,
  showServiceTitle: true,
  showServiceLocation: true,
  showTeamMembers: true,
  showServiceDate: true,
  showInvoiceCreator: true,
  showNotesBelow: true,
  showBlankFields: false,
  customTitle: "",
  paymentTerms: "Net 30",
  invoiceTheme: "default",
}

function InvoicePreview({
  invoice,
  settings,
  device,
  documentBranding,
}: {
  invoice: AdminInvoice
  settings: DisplaySettings
  device: PreviewDevice
  documentBranding: OrganizationDocumentBranding
}) {
  const previewLines = useMemo(() => filterLineItemsForDisplay(invoice.lineItems), [invoice.lineItems])
  const titleText = (invoice.title ?? "").trim()
  const textualFallback = useMemo(
    () => buildInvoiceTextualDetailFallback(invoice, { includeInvoiceSubject: true }),
    [invoice],
  )

  const invoiceLabel = invoice.invoiceNumber?.trim() || "Invoice"
  const storedSubtotal = invoiceStoredSubtotalDollars(invoice)
  const taxAmt = settings.showTax ? invoiceTaxDollars(invoice) : 0
  const showTaxRows = settings.showTax && shouldShowInvoiceTaxRows(invoice)
  const total = invoiceGrandTotalDollarsDisplay(invoice)
  const totalPaid =
    invoice.totalPaidCents != null ? invoice.totalPaidCents / 100 : invoice.status === "Paid" ? total : 0
  const amountDue =
    invoice.balanceDueCents != null
      ? Math.max(0, invoice.balanceDueCents / 100)
      : invoice.status === "Paid"
        ? 0
        : total

  const isBold    = settings.invoiceTheme === "bold"
  const isMinimal = settings.invoiceTheme === "minimal"
  const linkedWo = invoice.linkedWorkOrderIds?.length
    ? invoice.linkedWorkOrderIds
    : invoice.workOrderId
      ? [invoice.workOrderId]
      : []

  const wrapClass = device === "mobile"  ? "max-w-[320px]"
                  : device === "tablet"  ? "max-w-[480px]"
                  : device === "pdf"     ? "max-w-[595px]"
                  : "w-full"

  const headerVariant = isBold ? "bold" : isMinimal ? "minimal" : "default"

  return (
    <div className={cn("mx-auto transition-all duration-300", wrapClass)}>
      <div className={cn(
        "bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm font-sans text-gray-800 dark:bg-[#0B111E] dark:border-[#25324C] dark:text-foreground",
        device === "pdf" && "rounded-none shadow-none",
      )}>
        <OrganizationDocumentHeader
          branding={documentBranding}
          variant={headerVariant}
          className={cn(device === "pdf" && "px-6")}
          rightColumn={
            <>
              <p className={cn("text-lg font-bold tracking-tight", isBold ? "text-white" : "text-[color:var(--primary)]")}>
                {settings.customTitle || "INVOICE"}
              </p>
              <p className={cn("text-xs font-semibold mt-0.5", isBold ? "text-white/80" : "text-gray-700")}>
                {invoiceLabel}
              </p>
              <div className="mt-2 flex flex-col items-end gap-0.5">
                <span className={cn("text-[10px]", isBold ? "text-white/70" : "text-gray-500")}>Date: {fmtDate(invoice.issueDate)}</span>
                <span className={cn("text-[10px]", isBold ? "text-white/70" : "text-gray-500")}>Due: {fmtDate(invoice.dueDate)}</span>
                <span className={cn("text-[10px]", isBold ? "text-white/70" : "text-gray-500")}>Status: {invoice.status}</span>
                {settings.paymentTerms && (
                  <span className={cn("text-[10px]", isBold ? "text-white/70" : "text-gray-500")}>Terms: {settings.paymentTerms}</span>
                )}
              </div>
            </>
          }
        />

        {/* Bill To + Service Address */}
        <div className="px-8 py-5 grid grid-cols-2 gap-6 border-b border-gray-100">
          <div>
            <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">Bill To</p>
            <p className="text-xs font-semibold text-gray-900">{invoice.billingName || invoice.customerName}</p>
            {invoiceBillingAddressLine(invoice) ? (
              <p className="text-[10px] text-gray-500 mt-0.5">{invoiceBillingAddressLine(invoice)}</p>
            ) : null}
            {settings.showCustomerEmail && invoice.billingContactEmail?.trim() ? (
              <p className="text-[10px] text-gray-500 mt-0.5">{invoice.billingContactEmail.trim()}</p>
            ) : null}
            {settings.showCustomerPhone && invoice.billingContactPhone?.trim() ? (
              <p className="text-[10px] text-gray-500">{invoice.billingContactPhone.trim()}</p>
            ) : null}
            {invoice.poNumber ? (
              <p className="text-[10px] text-gray-500 mt-0.5">PO: {invoice.poNumber}</p>
            ) : null}
          </div>
          {settings.showServiceAddress && (
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">Service / equipment</p>
              <p className="text-xs font-semibold text-gray-900">{invoice.customerName}</p>
              <p className="text-[10px] text-gray-500 mt-0.5 leading-relaxed">
                {invoice.equipmentName?.trim()
                  ? invoice.equipmentName.trim()
                  : "Equipment and on-site details follow the linked work order(s)."}
              </p>
            </div>
          )}
        </div>

        {/* Service info */}
        {(settings.showServiceTitle || settings.showServiceLocation || settings.showTeamMembers || settings.showServiceDate) && (
          <div className="px-8 py-4 bg-gray-50/70 border-b border-gray-100">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2">
              {settings.showServiceTitle && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">Service</span>
                  <span className="text-[10px] text-gray-700">{invoice.equipmentName}</span>
                </div>
              )}
              {settings.showServiceLocation && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">Location</span>
                  <span className="text-[10px] text-gray-700">—</span>
                </div>
              )}
              {settings.showTeamMembers && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">Technician</span>
                  <span className="text-[10px] text-gray-700">—</span>
                </div>
              )}
              {settings.showServiceDate && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">Service Date</span>
                  <span className="text-[10px] text-gray-700">{fmtDate(invoice.issueDate)}</span>
                </div>
              )}
              {settings.showInvoiceCreator && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">Created By</span>
                  <span className="text-[10px] text-gray-700">{invoice.createdBy}</span>
                </div>
              )}
              {linkedWo.length > 0 && (
                <div>
                  <span className="text-[9px] font-bold uppercase tracking-widest text-gray-400 block mb-0.5">
                    Work order{linkedWo.length > 1 ? "s" : ""}
                  </span>
                  <span className="text-[10px] font-mono text-gray-700 leading-relaxed">
                    {linkedWo.map((id) => getWorkOrderDisplay({ id })).join(", ")}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {titleText ? (
          <div className="px-8 py-3 border-b border-gray-100 bg-gray-50/40 dark:bg-[#111827]/40">
            <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mb-0.5">Invoice subject</p>
            <p className="text-sm font-semibold text-gray-900 dark:text-foreground leading-snug">{titleText}</p>
          </div>
        ) : null}

        {/* Line items */}
        {settings.showLineItems && (
          <div className="px-8 py-5">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b-2 border-gray-200">
                  {settings.showLineItemNames && <th className="text-left pb-2 text-[9px] font-bold uppercase tracking-widest text-gray-400">Description</th>}
                  {settings.showSku         && <th className="text-left pb-2 text-[9px] font-bold uppercase tracking-widest text-gray-400 w-20">SKU</th>}
                  {settings.showQty         && <th className="text-right pb-2 text-[9px] font-bold uppercase tracking-widest text-gray-400 w-10">Qty</th>}
                  {settings.showUnitPrice   && <th className="text-right pb-2 text-[9px] font-bold uppercase tracking-widest text-gray-400 w-20">Unit</th>}
                  {settings.showTotalPrice  && <th className="text-right pb-2 text-[9px] font-bold uppercase tracking-widest text-gray-400 w-20">Amount</th>}
                </tr>
              </thead>
              <tbody>
                {previewLines.length > 0 ? (
                  previewLines.map((item, i) => (
                    <tr key={i} className="border-b border-gray-100">
                      {settings.showLineItemNames && (
                        <td className="py-2.5 pr-4">
                          <p className="text-xs text-gray-800 font-medium">{item.description?.trim() ? item.description : "—"}</p>
                          {settings.showLineItemDescriptions &&
                          item.item_type?.trim() &&
                          !looksLikeUuid(item.item_type.trim()) ? (
                            <p className="text-[10px] text-gray-400 mt-0.5">{item.item_type.trim()}</p>
                          ) : null}
                        </td>
                      )}
                      {settings.showSku && (
                        <td className="py-2.5 text-[10px] font-mono text-gray-400">
                          {item.sku?.trim() && !looksLikeUuid(item.sku.trim()) ? item.sku : "—"}
                        </td>
                      )}
                      {settings.showQty && <td className="py-2.5 text-right text-[10px] text-gray-600">{item.qty}</td>}
                      {settings.showUnitPrice && (
                        <td className="py-2.5 text-right text-[10px] text-gray-600">{fmtCurrency(item.unit)}</td>
                      )}
                      {settings.showTotalPrice && (
                        <td className="py-2.5 text-right text-[10px] font-semibold text-gray-800">
                          {fmtCurrency(item.qty * item.unit)}
                        </td>
                      )}
                    </tr>
                  ))
                ) : textualFallback ? (
                  <tr>
                    <td
                      colSpan={Math.max(
                        1,
                        (settings.showLineItemNames ? 1 : 0) +
                          (settings.showSku ? 1 : 0) +
                          (settings.showQty ? 1 : 0) +
                          (settings.showUnitPrice ? 1 : 0) +
                          (settings.showTotalPrice ? 1 : 0),
                      )}
                      className="py-4 text-[10px] text-gray-700 dark:text-foreground/90 leading-relaxed whitespace-pre-wrap"
                    >
                      {textualFallback}
                    </td>
                  </tr>
                ) : (
                  <tr>
                    <td
                      colSpan={Math.max(
                        1,
                        (settings.showLineItemNames ? 1 : 0) +
                          (settings.showSku ? 1 : 0) +
                          (settings.showQty ? 1 : 0) +
                          (settings.showUnitPrice ? 1 : 0) +
                          (settings.showTotalPrice ? 1 : 0),
                      )}
                      className="py-4 text-[10px] text-gray-500 italic"
                    >
                      No line-item rows on file — totals below use the stored invoice amounts.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            {/* Totals */}
            <div className="mt-4 flex flex-col items-end gap-1">
              {settings.showSubtotal && (
                <div className="flex items-center gap-8 text-xs">
                  <span className="text-gray-500 font-medium">Subtotal</span>
                  <span className="w-24 text-right text-gray-700">{fmtCurrency(storedSubtotal)}</span>
                </div>
              )}
              {showTaxRows && (
                <div className="flex items-center gap-8 text-xs">
                  <span className="text-gray-500 font-medium">
                    {settings.showTotalTax ? "Total tax" : invoiceTaxRowLabel(invoice)}
                  </span>
                  <span className="w-24 text-right text-gray-700">{fmtCurrency(taxAmt)}</span>
                </div>
              )}
              <div className="flex items-center gap-8 border-t-2 border-gray-800 pt-2 mt-1">
                <span className={cn("text-sm font-bold", isBold ? "text-[color:var(--primary)]" : "text-gray-900")}>Total</span>
                <span className={cn("w-24 text-right text-sm font-bold tabular-nums", isBold ? "text-[color:var(--primary)]" : "text-gray-900")}>
                  {fmtCurrency(total)}
                </span>
              </div>
              {totalPaid > 0 ? (
                <div className="flex items-center gap-8 text-xs">
                  <span className="text-green-600 font-semibold">Amount paid</span>
                  <span className="w-24 text-right text-green-600 font-semibold tabular-nums">{fmtCurrency(totalPaid)}</span>
                </div>
              ) : null}
              <div className="flex items-center gap-8 text-xs">
                <span
                  className={cn(
                    "font-semibold",
                    amountDue <= 0 ? "text-green-600" : "text-[color:var(--status-warning)]",
                  )}
                >
                  {amountDue <= 0 ? "Balance" : "Balance due"}
                </span>
                <span
                  className={cn(
                    "w-24 text-right font-bold tabular-nums",
                    amountDue <= 0 ? "text-green-600" : "text-[color:var(--status-warning)]",
                  )}
                >
                  {fmtCurrency(amountDue)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Notes */}
        {settings.showNotesBelow && invoice.notes && (
          <div className="px-8 py-4 border-t border-gray-100 bg-gray-50/50">
            <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">Notes</p>
            <p className="text-[10px] text-gray-600 leading-relaxed">{invoice.notes}</p>
          </div>
        )}

        {/* Payment link */}
        <div className="px-8 py-4 border-t border-gray-100">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[9px] font-bold uppercase tracking-widest text-gray-400 mb-1">Pay Online</p>
              <p className="text-[10px] text-[color:var(--primary)] font-medium">
                {documentBranding.companyWebsite
                  ? documentBranding.companyWebsite
                  : "Secure payment link when billing is connected"}
              </p>
            </div>
            <div className="text-right min-w-0">
              {documentBranding.companyEmail ? (
                <p className="text-[9px] text-gray-400 break-all">{documentBranding.companyEmail}</p>
              ) : null}
              {documentBranding.companyWebsite ? (
                <p className="text-[9px] text-gray-400 break-all">{documentBranding.companyWebsite}</p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Settings Panel ───────────────────────────────────────────────────────────

interface ToggleRowProps {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}
function ToggleRow({ label, checked, onChange }: ToggleRowProps) {
  return (
    <label className="flex items-center justify-between gap-3 py-1.5 cursor-pointer group">
      <span className="text-xs text-foreground group-hover:text-foreground/80 transition-colors">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150",
          checked ? "bg-primary" : "bg-muted-foreground/30",
        )}
      >
        <span className={cn(
          "pointer-events-none inline-block h-3 w-3 rounded-full bg-white shadow-sm transform transition-transform duration-150",
          checked ? "translate-x-3" : "translate-x-0",
        )} />
      </button>
    </label>
  )
}

function SettingsPanel({
  settings,
  onChange,
}: {
  settings: DisplaySettings
  onChange: (s: DisplaySettings) => void
}) {
  function set<K extends keyof DisplaySettings>(key: K, val: DisplaySettings[K]) {
    onChange({ ...settings, [key]: val })
  }

  const THEMES = [
    { value: "default", label: "Default" },
    { value: "minimal", label: "Minimal" },
    { value: "bold",    label: "Bold" },
  ]

  return (
    <div className="flex flex-col gap-5">
      {/* Editable fields */}
      <div className="space-y-3">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Editable Fields</p>
        <div>
          <label className="text-[10px] text-muted-foreground font-medium block mb-1">Custom Invoice Title</label>
          <input
            type="text"
            value={settings.customTitle}
            onChange={(e) => set("customTitle", e.target.value)}
            placeholder="INVOICE"
            className={cn(DRAWER_FIELD_CLASS, "w-full px-2 py-1.5")}
          />
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground font-medium block mb-1">Payment Terms</label>
          <select
            value={settings.paymentTerms}
            onChange={(e) => set("paymentTerms", e.target.value)}
            className={cn(DRAWER_FIELD_CLASS, "w-full px-2 py-1.5 cursor-pointer")}
          >
            {["Net 15", "Net 30", "Net 45", "Net 60", "Due on Receipt"].map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-[10px] text-muted-foreground font-medium block mb-1">Invoice Theme</label>
          <div className="flex gap-2">
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => set("invoiceTheme", t.value as DisplaySettings["invoiceTheme"])}
                className={cn(
                  "flex-1 py-1.5 rounded border text-xs font-medium transition-colors cursor-pointer",
                  settings.invoiceTheme === t.value
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-transparent text-foreground border-border hover:border-primary/50",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-border" />

      {/* Display toggles */}
      <div className="space-y-1">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">Line Items</p>
        <ToggleRow label="Display Line Items"             checked={settings.showLineItems}             onChange={(v) => set("showLineItems", v)} />
        <ToggleRow label="Display Line Item Names"        checked={settings.showLineItemNames}         onChange={(v) => set("showLineItemNames", v)} />
        <ToggleRow label="Display Line Item Descriptions" checked={settings.showLineItemDescriptions}  onChange={(v) => set("showLineItemDescriptions", v)} />
        <ToggleRow label="Display SKU / Item Number"      checked={settings.showSku}                   onChange={(v) => set("showSku", v)} />
        <ToggleRow label="Display Quantity"               checked={settings.showQty}                   onChange={(v) => set("showQty", v)} />
        <ToggleRow label="Display Unit Price"             checked={settings.showUnitPrice}             onChange={(v) => set("showUnitPrice", v)} />
        <ToggleRow label="Display Tax"                    checked={settings.showTax}                   onChange={(v) => set("showTax", v)} />
        <ToggleRow label="Display Total Price"            checked={settings.showTotalPrice}            onChange={(v) => set("showTotalPrice", v)} />
        <ToggleRow label="Display Subtotal"               checked={settings.showSubtotal}              onChange={(v) => set("showSubtotal", v)} />
        <ToggleRow label="Display Total Tax"              checked={settings.showTotalTax}              onChange={(v) => set("showTotalTax", v)} />
      </div>

      <div className="border-t border-border" />

      <div className="space-y-1">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">Customer Info</p>
        <ToggleRow label="Display Customer Service Address" checked={settings.showServiceAddress}  onChange={(v) => set("showServiceAddress", v)} />
        <ToggleRow label="Display Customer Phone"           checked={settings.showCustomerPhone}   onChange={(v) => set("showCustomerPhone", v)} />
        <ToggleRow label="Display Customer Email"           checked={settings.showCustomerEmail}   onChange={(v) => set("showCustomerEmail", v)} />
      </div>

      <div className="border-t border-border" />

      <div className="space-y-1">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">Service Details</p>
        <ToggleRow label="Display Service Title"          checked={settings.showServiceTitle}    onChange={(v) => set("showServiceTitle", v)} />
        <ToggleRow label="Display Service Location"       checked={settings.showServiceLocation} onChange={(v) => set("showServiceLocation", v)} />
        <ToggleRow label="Display Assigned Team Members"  checked={settings.showTeamMembers}     onChange={(v) => set("showTeamMembers", v)} />
        <ToggleRow label="Display Service Start Date"     checked={settings.showServiceDate}     onChange={(v) => set("showServiceDate", v)} />
        <ToggleRow label="Display Invoice Creator"        checked={settings.showInvoiceCreator}  onChange={(v) => set("showInvoiceCreator", v)} />
        <ToggleRow label="Display Notes Below Total"      checked={settings.showNotesBelow}      onChange={(v) => set("showNotesBelow", v)} />
        <ToggleRow label="Show Blank Custom Fields"       checked={settings.showBlankFields}     onChange={(v) => set("showBlankFields", v)} />
      </div>
    </div>
  )
}

// ─── Modals ───────────────────────────────────────────────────────────────────

function EmailModal({
  invoice,
  variant,
  organizationId,
  organizationName,
  refreshInvoices,
  onClose,
  onSent,
  onError,
}: {
  invoice: AdminInvoice
  variant: "send" | "resend"
  organizationId: string | null | undefined
  organizationName: string
  refreshInvoices: () => Promise<void>
  onClose: () => void
  onSent?: () => void
  onError?: (message: string) => void
}) {
  const invoiceLabel = invoice.invoiceNumber?.trim() || "Invoice"
  const signOff = organizationName.trim() || "Your team"
  const billingEmail = invoice.billingContactEmail?.trim() ?? ""
  const [sending, setSending] = useState(false)
  const [to, setTo] = useState(() => (isValidEmail(billingEmail) ? billingEmail : ""))
  const [subject, setSubject] = useState(`${invoiceLabel} — ${signOff}`)
  const [body, setBody] = useState(
    `Please use the secure link in this email to view your invoice. A PDF is attached for your records.\n\nThank you,\n${signOff}`,
  )

  async function handleSend() {
    if (sending) return
    if (!organizationId?.trim()) {
      onError?.("Select an organization to send email.")
      return
    }
    const trimmedTo = to.trim()
    if (!isValidEmail(trimmedTo)) {
      onError?.("Enter a valid recipient email address.")
      return
    }
    setSending(true)
    try {
      const res = await fetch("/api/invoices/send-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organizationId.trim(),
          invoiceId: invoice.id,
          to: trimmedTo,
          subject: subject.trim(),
          message: body.trim(),
          variant,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { message?: string }
      if (!res.ok) {
        onError?.(typeof data.message === "string" ? data.message : "Could not send email.")
        return
      }
      await refreshInvoices()
      onSent?.()
      onClose()
    } catch (e) {
      onError?.(e instanceof Error ? e.message : "Could not send email.")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={cn("fixed inset-0 flex items-center justify-center p-4", NESTED_OVER_DRAWER_Z)}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !sending && onClose()} />
      <div className={cn(DRAWER_STACKED_MODAL, "relative z-[1] max-w-lg")}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <Mail className="w-4 h-4 text-primary" />{" "}
            {variant === "resend" ? "Resend Invoice to Customer" : "Email Invoice to Customer"}
          </h3>
          <button type="button" onClick={() => !sending && onClose()} disabled={sending} className="p-1 rounded hover:bg-muted transition-colors cursor-pointer disabled:opacity-50">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto max-h-[70vh]">
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">To</label>
            <input type="email" value={to} onChange={(e) => setTo(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")} />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">Subject</label>
            <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")} />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">Message</label>
            <textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2 resize-none")} />
          </div>
          <div className="flex items-start gap-2 p-3 rounded-lg bg-muted/40 border border-border">
            <Paperclip className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-0.5" />
            <span className="text-xs text-muted-foreground leading-snug">
              A detailed PDF is attached when delivery succeeds. The customer email also includes a secure portal link.
            </span>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-border">
          <Button size="sm" variant="outline" onClick={onClose} disabled={sending} className="text-xs cursor-pointer disabled:opacity-50">
            Cancel
          </Button>
          <Button
            size="sm"
            variant="default"
            onClick={() => void handleSend()}
            disabled={sending}
            className="text-xs gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {sending ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Sending...
              </>
            ) : variant === "resend" ? (
              <>
                <Mail className="w-3.5 h-3.5" /> Resend Invoice
              </>
            ) : (
              <>
                <Mail className="w-3.5 h-3.5" /> Send Email
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}

function SmsModal({
  invoice,
  organizationName,
  onClose,
}: {
  invoice: AdminInvoice
  organizationName: string
  onClose: () => void
}) {
  const invoiceLabel = invoice.invoiceNumber?.trim() || "Invoice"
  const signOff = organizationName.trim() || "Your team"
  const [phone, setPhone] = useState("(555) 010-0001")
  const [msg,   setMsg]   = useState(
    `Hi, this is ${signOff}. Invoice ${invoiceLabel} for ${fmtCurrency(invoice.amount)} is due ${fmtDate(invoice.dueDate)}. Reply for payment options.`,
  )

  return (
    <div className={cn("fixed inset-0 flex items-center justify-center p-4", NESTED_OVER_DRAWER_Z)}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className={cn(DRAWER_STACKED_MODAL, "relative z-[1] max-w-md")}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-primary" /> SMS Invoice to Customer
          </h3>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-muted transition-colors cursor-pointer">
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
        <div className="p-5 space-y-3">
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">Phone Number</label>
            <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")} />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">Message</label>
            <textarea rows={5} value={msg} onChange={(e) => setMsg(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2 resize-none")} />
            <p className="text-[10px] text-muted-foreground mt-1 text-right">{msg.length} / 160 chars</p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-border">
          <Button size="sm" variant="outline" onClick={onClose} className="text-xs cursor-pointer">Cancel</Button>
          <Button size="sm" variant="default" onClick={onClose} className="text-xs gap-1.5 cursor-pointer">
            <MessageSquare className="w-3.5 h-3.5" /> Send SMS
          </Button>
        </div>
      </div>
    </div>
  )
}

function PaymentModal({
  invoice,
  onClose,
  onSuccess,
  onError,
}: {
  invoice: AdminInvoice
  onClose: () => void
  onSuccess: (message: string) => void
  onError: (message: string) => void
}) {
  const { recordInvoicePayment } = useInvoices()
  const grand = invoiceGrandTotalDollars(invoice)
  const balanceDollars =
    invoice.balanceDueCents != null
      ? invoice.balanceDueCents / 100
      : invoice.status === "Paid"
        ? 0
        : grand
  const defaultAmt = balanceDollars > 0 && balanceDollars < grand ? balanceDollars : grand

  const [amount, setAmount] = useState(defaultAmt.toString())
  const [method, setMethod] = useState("Check")
  const [refNum, setRefNum] = useState("")
  const [note, setNote] = useState("")
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setAmount(defaultAmt.toString())
  }, [invoice.id, defaultAmt])

  async function submit() {
    const amt = Number(amount)
    if (!Number.isFinite(amt) || amt <= 0) {
      onError("Enter a valid payment amount.")
      return
    }
    const cents = Math.round(amt * 100)
    setBusy(true)
    const { error } = await recordInvoicePayment(invoice.id, {
      amountCents: cents,
      paidOn: payDate,
      paymentMethod: mapUiPaymentMethodToDb(method),
      reference: refNum.trim() || null,
      note: note.trim() || null,
    })
    setBusy(false)
    if (error) {
      onError(error)
      return
    }
    onSuccess("Payment recorded.")
    onClose()
  }

  return (
    <div className={cn("fixed inset-0 flex items-center justify-center p-4", NESTED_OVER_DRAWER_Z)}>
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !busy && onClose()} />
      <div className={cn(DRAWER_STACKED_MODAL, "relative z-[1] max-w-md")}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-primary" /> Record Payment
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1 rounded hover:bg-muted transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
        <div className="p-5 space-y-3">
          <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-semibold">Invoice total</p>
              <p className="text-sm font-bold text-primary tabular-nums">{fmtCurrency(grand)}</p>
              {invoice.balanceDueCents != null && invoice.balanceDueCents > 0 ? (
                <p className="text-[10px] text-muted-foreground mt-1 tabular-nums">
                  Balance due {fmtCurrency(invoice.balanceDueCents / 100)}
                </p>
              ) : null}
            </div>
            <DollarSign className="w-8 h-8 text-primary/30 shrink-0" />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">
              Amount received
            </label>
            <input
              type="number"
              value={amount}
              disabled={busy}
              onChange={(e) => setAmount(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")}
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">
              Payment method
            </label>
            <select
              value={method}
              disabled={busy}
              onChange={(e) => setMethod(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2 cursor-pointer")}
            >
              {["Check", "ACH / Bank Transfer", "Wire transfer", "Credit Card", "Cash", "Zelle", "Other"].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">
              Reference / check number
            </label>
            <input
              type="text"
              value={refNum}
              disabled={busy}
              onChange={(e) => setRefNum(e.target.value)}
              placeholder="Optional"
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")}
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">Note</label>
            <textarea
              rows={2}
              value={note}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional internal note"
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2 resize-none")}
            />
          </div>
          <div>
            <label className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground block mb-1">
              Payment date
            </label>
            <input
              type="date"
              value={payDate}
              disabled={busy}
              onChange={(e) => setPayDate(e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full px-3 py-2")}
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-border">
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose} className="text-xs cursor-pointer">
            Cancel
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={busy}
            onClick={() => void submit()}
            className="text-xs gap-1.5 cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            Record payment
          </Button>
        </div>
      </div>
    </div>
  )
}

// ─── Tab content ──────────────────────────────────────────────────────────────

function InfoTab({
  invoice,
  editing,
  draft,
  draftItems,
  setDraftItems,
  setField,
  organizationName,
  onApplyReminder,
  catalogLineActions,
  showFinancials,
  organizationId,
}: {
  invoice: AdminInvoice
  editing: boolean
  draft: Partial<AdminInvoice>
  draftItems: LineItem[]
  setDraftItems: (items: LineItem[]) => void
  setField: <K extends keyof AdminInvoice>(k: K, v: AdminInvoice[K]) => void
  organizationName: string
  onApplyReminder: (t: string) => void
  catalogLineActions?: ReactNode
  showFinancials: boolean
  organizationId?: string | null
}) {
  const currentStatus = (draft.status ?? invoice.status) as InvoiceStatus
  const displayTotal  = editing
    ? draftItems.reduce((s, i) => s + i.qty * i.unit, 0)
    : invoice.amount

  return (
    <div className="space-y-5">
      {/* Overdue banner */}
      {showFinancials && currentStatus === "Overdue" && !editing && (
        <div className="flex items-center gap-2.5 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive text-sm font-medium">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Payment overdue since {fmtDate(invoice.dueDate)} — {daysOverdue(invoice.dueDate)} days
        </div>
      )}

      {/* AI Tools — invoice reminders assume billing visibility */}
      {!editing && showFinancials && (
        <AIToolsPanel
          invoice={invoice}
          organizationName={organizationName}
          onApplyReminder={onApplyReminder}
        />
      )}

      {/* Invoicing Phase 2 — Service source (linked work orders, technicians, certs) */}
      {!editing && organizationId ? (
        <InvoiceSourcePanel
          organizationId={organizationId}
          invoiceId={invoice.id}
          legacyWorkOrderId={invoice.workOrderId || null}
        />
      ) : null}

      {/* Invoice Details */}
      <Section title="Invoice Details">
        <Row label="Customer" value={
          <Link href={`/customers?open=${invoice.customerId}`} className="text-primary hover:underline cursor-pointer font-medium">
            {invoice.customerName}
          </Link>
        } />
        <Row label="Equipment" value={invoice.equipmentName} />
        {invoice.workOrderId && (
          <Row label="Work Order" value={
            <Link href={`/work-orders?open=${invoice.workOrderId}`} className="text-primary font-mono hover:underline cursor-pointer">
              {getWorkOrderDisplay({ id: invoice.workOrderId })}
            </Link>
          } />
        )}
        {invoice.calibrationRecordId && invoice.workOrderId ? (
          <Row
            label="Certificate"
            value={
              <div className="flex flex-col gap-1 text-xs">
                <span className="font-medium text-[color:var(--status-success)]">Certificate completed</span>
                <Link
                  href={`/work-orders?open=${invoice.workOrderId}&tab=certificates`}
                  className="text-primary hover:underline cursor-pointer"
                >
                  Open certificate in work order
                </Link>
              </div>
            }
          />
        ) : null}
        <Row label="Issued" value={fmtDate(invoice.issueDate)} />
        {editing ? (
          <EditRow label="Due Date">
            <input type="date" value={draft.dueDate ?? ""} onChange={(e) => setField("dueDate", e.target.value)}
              className={cn(DRAWER_FIELD_CLASS, "w-full")} />
          </EditRow>
        ) : (
          <Row label="Due Date" value={
            <span className={invoice.status === "Overdue" ? "text-destructive font-semibold" : ""}>{fmtDate(invoice.dueDate)}</span>
          } />
        )}
        {!editing && (invoice.paymentTermsKey || invoice.termsCode) ? (
          <Row
            label="Payment Terms"
            value={
              <span className="inline-flex items-center gap-1 text-xs">
                <Badge variant="outline" className="text-[10px] font-semibold">
                  {invoice.paymentTermsLabel || invoiceTermsCodeLabel(invoice.paymentTermsKey || invoice.termsCode)}
                </Badge>
                {(invoice.paymentTermsKey || invoice.termsCode) === "custom" && (invoice.paymentTermsDays || invoice.termsCustomDays)
                  ? `${invoice.paymentTermsDays || invoice.termsCustomDays} days`
                  : null}
                {invoice.dueDateOverridden ? " · due date manually overridden" : null}
              </span>
            }
          />
        ) : null}
        {editing ? (
          <EditRow label="Status">
            <select value={draft.status ?? invoice.status} onChange={(e) => setField("status", e.target.value as InvoiceStatus)}
              className={cn(DRAWER_FIELD_CLASS, "w-full cursor-pointer")}>
              {ALL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </EditRow>
        ) : (
          <Row label="Status" value={
            <Badge variant="outline" className={cn("text-[10px] font-semibold", INVOICE_STATUS_BADGE_CLASSNAME[invoice.status])}>{invoice.status}</Badge>
          } />
        )}
        {!editing && showFinancials && invoice.paymentAllocationState ? (
          <Row
            label="Payment allocation"
            value={
              <span className="inline-flex flex-wrap items-center gap-1">
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px] font-semibold",
                    invoice.paymentAllocationState === "paid"
                      ? "bg-[color:var(--status-success)]/10 text-[color:var(--status-success)] border-[color:var(--status-success)]/30"
                      : invoice.paymentAllocationState === "partial"
                        ? "bg-[color:var(--status-warning)]/10 text-[color:var(--status-warning)] border-[color:var(--status-warning)]/30"
                        : invoice.paymentAllocationState === "overpaid"
                          ? "bg-[color:var(--ds-info-bg)] text-[color:var(--ds-info-text)] border-[color:var(--ds-info-border)]"
                          : "bg-muted text-muted-foreground border-border",
                  )}
                >
                  {paymentAllocationUiLabel(invoice.paymentAllocationState)}
                </Badge>
                {invoice.balanceDueCents != null && invoice.balanceDueCents > 0 ? (
                  <span className="text-[10px] text-muted-foreground tabular-nums">
                    {fmtCurrency(invoice.balanceDueCents / 100)} due
                  </span>
                ) : null}
              </span>
            }
          />
        ) : null}
        {!editing && invoice.sentAt && (
          <Row label="Sent" value={`Sent on ${fmtDate(invoice.sentAt)}`} />
        )}
        {showFinancials && invoice.paidDate && (
          <Row label="Paid On" value={<span className="text-[color:var(--status-success)] font-semibold">{fmtDate(invoice.paidDate)}</span>} />
        )}
        {!editing && (invoice.billingName || invoiceBillingAddressLine(invoice) || invoice.poNumber || invoice.invoiceInstructions) ? (
          <Row
            label="Billing"
            value={
              <div className="space-y-1 text-xs">
                <p className="font-medium text-foreground">{invoice.billingName || invoice.customerName}</p>
                {invoiceBillingAddressLine(invoice) ? (
                  <p className="text-muted-foreground">{invoiceBillingAddressLine(invoice)}</p>
                ) : null}
                {invoice.poNumber ? <p className="text-muted-foreground">PO: {invoice.poNumber}</p> : null}
                {invoice.invoiceInstructions ? (
                  <p className="rounded-md border border-border bg-muted/20 px-2 py-1 text-muted-foreground">
                    {invoice.invoiceInstructions}
                  </p>
                ) : null}
              </div>
            }
          />
        ) : null}
        {!editing && (invoice.taxCalculationMode || invoice.taxAmount != null || invoice.taxableSubtotal != null) ? (
          <Row
            label="Tax"
            value={
              <div className="space-y-1 text-xs">
                <p className="font-medium text-foreground">
                  {formatTaxModeLabel(invoice.taxCalculationMode)}
                </p>
                <p className="text-muted-foreground">
                  Basis: {formatTaxBasisLabel(invoice.taxBasis)}
                  {invoice.taxJurisdictionLabel ? ` · ${invoice.taxJurisdictionLabel}` : ""}
                </p>
                <p className="text-muted-foreground">
                  Taxable {fmtCurrency(invoice.taxableSubtotal ?? 0)} · Non-taxable {fmtCurrency(invoice.nonTaxableSubtotal ?? 0)}
                </p>
                <p className="text-muted-foreground">
                  Rate {invoice.taxRatePercent ?? 0}% · Tax {fmtCurrency(invoice.taxAmount ?? 0)}
                </p>
                {invoice.taxExemptionApplied ? (
                  <p className="rounded-md border border-border bg-muted/20 px-2 py-1 text-muted-foreground">
                    Exemption applied{invoice.taxExemptionReason ? `: ${invoice.taxExemptionReason}` : ""}
                  </p>
                ) : null}
                {invoice.taxProviderReference ? (
                  <p className="text-muted-foreground">Provider ref: {invoice.taxProviderReference}</p>
                ) : null}
                {(() => {
                  const snap = invoice.taxSnapshotJson
                  if (!snap || typeof snap !== "object") return null
                  const o = snap as { components?: unknown; engine?: unknown }
                  if (!Array.isArray(o.components) || o.components.length === 0) return null
                  return (
                    <div className="rounded-md border border-border bg-muted/15 px-2 py-1.5 space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Jurisdiction stack (snapshot)
                      </p>
                      <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                        {(o.components as Array<{ name?: string; ratePercent?: number; code?: string }>).map(
                          (c, idx) => (
                            <li key={idx}>
                              {(c.name ?? c.code ?? "Component").toString()} — {Number(c.ratePercent ?? 0)}%
                            </li>
                          ),
                        )}
                      </ul>
                      {typeof o.engine === "string" ? (
                        <p className="text-[10px] text-muted-foreground">Engine: {o.engine}</p>
                      ) : null}
                    </div>
                  )
                })()}
              </div>
            }
          />
        ) : null}
        <Row label="Created By" value={invoice.createdBy} />
      </Section>

      {!editing ? <InvoicePortalCertificatePanel invoice={invoice} /> : null}

      {/* Total card */}
      {showFinancials ? (
        <div className="rounded-lg bg-primary/5 border border-primary/20 p-4 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Invoice Total</p>
            <p className="text-2xl font-bold text-foreground mt-0.5 tabular-nums">{fmtCurrency(displayTotal)}</p>
          </div>
          <DollarSign className="w-8 h-8 text-primary/30" />
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
          Invoice totals and payment status are hidden for your role. Operational details (customer, work order, certificate
          links) remain visible.
        </div>
      )}

      {!editing && invoice.title?.trim() ? (
        <Section title="Invoice subject">
          <p className={cn(DRAWER_NESTED_CARD, "text-xs font-medium text-foreground leading-relaxed p-3")}>
            {invoice.title.trim()}
          </p>
        </Section>
      ) : null}

      {/* Line items */}
      <Section title="Line Items">
        {editing ? (
          <EditableLineItems
            items={draftItems}
            onChange={setDraftItems}
            extraActions={catalogLineActions}
          />
        ) : (
          <ReadOnlyLineItems
            items={invoice.lineItems}
            total={invoice.amount}
            maskMoney={!showFinancials}
            detailFallback={buildInvoiceTextualDetailFallback(invoice, { includeInvoiceSubject: true })}
          />
        )}
      </Section>

      {/* Notes */}
      <Section title="Notes">
        {editing ? (
          <textarea
            rows={3}
            value={draft.notes ?? ""}
            onChange={(e) => setField("notes", e.target.value)}
            placeholder="Add notes..."
            className={cn(DRAWER_FIELD_CLASS, "w-full resize-none")}
          />
        ) : invoice.notes ? (
          <p className={cn(DRAWER_NESTED_CARD, "text-xs text-muted-foreground leading-relaxed p-3")}>{invoice.notes}</p>
        ) : (
          <p className="text-xs text-muted-foreground text-center py-3">No notes.</p>
        )}
      </Section>
    </div>
  )
}

type OrgPaymentRow = {
  id: string
  amount_cents: number
  paid_on: string
  payment_method: string
  reference: string | null
  note: string | null
  created_at: string
  created_by: string | null
}

type QuickBooksInvoiceSyncResponse = {
  connected: boolean
  connectionNeedsAttention?: boolean
  integrationHealth: {
    lastSuccessfulSyncAt: string | null
    lastSyncAttemptAt: string | null
    syncHealth: string
    lastSyncError: string | null
  } | null
  invoice: {
    quickBooksInvoiceId: string
    syncStatus: string
    lastError: string | null
    lastSyncedAt: string | null
    inbound: {
      checkedAt: string
      reviewState: string
      reviewReason: string | null
      qbFullyPaid: boolean
      qbPartiallyPaid: boolean
      suggestApplyPaidOn: string | null
    } | null
  } | null
  payments: Array<{
    paymentId: string
    quickBooks: { state: string; lastError: string | null }
  }>
}

type BlitzpayPhase2kDash = {
  partialPayments: { orgEnabled: boolean; platformAllowed: boolean; effective: boolean; minCents: number }
  scheduledPaymentsEnabled: boolean
  savedPaymentProfile: boolean
  autopayAuthorization: {
    status: "none" | "active" | "revoked"
    methodType: string | null
    consentAt: string | null
    revokedAt: string | null
  }
  scheduled: Array<{ id: string; scheduledFor: string; invoicePortionCents: number; status: string; createdByKind: string }>
  blitzpayPartialPaymentHistory: Array<{ paidOn: string; amountCents: number; referenceDisplay: string | null }>
}

function PaymentsTab({
  invoice,
  pushToast,
}: {
  invoice: AdminInvoice
  pushToast: (message: string, kind?: "success" | "error") => void
}) {
  const BLITZPAY_PI_UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const { permissions } = useOrgPermissions()
  const { refreshInvoices } = useInvoices()
  const activeOrg = useActiveOrganization()
  const orgId = activeOrg.status === "ready" ? activeOrg.organizationId : null
  const canEditPayments = permissions.canViewBilling && permissions.canEditInvoices
  const [blitzpayBusy, setBlitzpayBusy] = useState(false)
  const [blitzpayUnavailableReason, setBlitzpayUnavailableReason] = useState<string | null>(null)
  type BlitzpayActivityRow = {
    attemptNo: number
    attemptChannel?: string
    paymentSource: "staff_dashboard" | "customer_portal"
    displayStatus: "pending" | "succeeded" | "failed" | "canceled" | "expired"
    attemptStatusRaw: string
    failureCode: string | null
    createdAt: string
    amountCents: number | null
    currency: string | null
    blitzpayPaymentIntentId: string | null
    stripePiTail: string | null
    checkoutSessionTail: string | null
  }
  const [blitzpayActivity, setBlitzpayActivity] = useState<BlitzpayActivityRow[]>([])
  const [blitzpayPricingPreview, setBlitzpayPricingPreview] = useState<{
    invoiceBalanceCents: number
    paymentTowardInvoiceCents?: number
    remainingBalanceAfterPaymentCents?: number
    convenienceFeeCents: number
    totalChargeCents: number
    appliesToCustomer: boolean
    disclosureCopy: string
    availablePaymentMethods?: Array<{
      type: "card" | "us_bank_account"
      label: string
      convenienceFeeCents: number
      totalChargeCents: number
      disclosureCopy: string
      timelineCopy: string | null
    }>
    phase2k?: BlitzpayPhase2kDash | null
  } | null>(null)
  const [blitzpaySelectedMethod, setBlitzpaySelectedMethod] = useState<"card" | "us_bank_account">("card")
  const [blitzpayOutboundEmailConfigured, setBlitzpayOutboundEmailConfigured] = useState(false)
  const [blitzpayActivityErr, setBlitzpayActivityErr] = useState<string | null>(null)
  const [blitzpayActivityLoading, setBlitzpayActivityLoading] = useState(false)
  const [blitzpayCollections, setBlitzpayCollections] = useState<{
    reminders: Array<{
      id: string
      kind: string
      status: string
      channel: string
      scheduledFor: string
      sentAt: string | null
      skipReason: string | null
    }>
    paymentLinks: Array<{
      id: string
      status: string
      createdAt: string
      lastUsedAt: string | null
      useCount: number
    }>
    recoveryCase: {
      stage: string
      status: string
      reason: string
      recommendation: string | null
      lastReminderAt: string | null
      lastAttemptAt: string | null
      lastAttemptStatus: string | null
    } | null
    insights: Array<{ key: string; title: string; detail: string }>
  } | null>(null)
  const [blitzpayPhase2k, setBlitzpayPhase2k] = useState<BlitzpayPhase2kDash | null>(null)
  const [blitzpayStaffPortionDollars, setBlitzpayStaffPortionDollars] = useState("")
  const [blitzpayActivityRefresh, setBlitzpayActivityRefresh] = useState(0)
  const [blitzpayScheduleCancelBusy, setBlitzpayScheduleCancelBusy] = useState<string | null>(null)
  const [blitzpayRevokeAutopayBusy, setBlitzpayRevokeAutopayBusy] = useState(false)
  const [staffSchedMsg, setStaffSchedMsg] = useState<string | null>(null)
  const [staffSchedForLocal, setStaffSchedForLocal] = useState("")
  const [staffSchedPortionDollars, setStaffSchedPortionDollars] = useState("")
  const [staffSchedConsent, setStaffSchedConsent] = useState(false)
  const [staffSchedBusy, setStaffSchedBusy] = useState(false)
  const [blitzpayPaymentLinkBusy, setBlitzpayPaymentLinkBusy] = useState(false)
  const [blitzpayLinkCtlBusy, setBlitzpayLinkCtlBusy] = useState<string | null>(null)
  type BlitzpayRefundActivityRow = {
    orgInvoicePaymentId: string
    amountCents: number
    currency: string
    status: string
    appliedOn: string | null
    createdAt: string
  }
  type BlitzpayDisputeActivityRow = {
    id: string
    stripeDisputeIdTail: string
    amountCents: number
    currency: string
    status: string
    openedAt: string | null
    updatedAt: string
  }
  const [blitzpayRefunds, setBlitzpayRefunds] = useState<BlitzpayRefundActivityRow[]>([])
  const [blitzpayDisputes, setBlitzpayDisputes] = useState<BlitzpayDisputeActivityRow[]>([])
  const [refundTarget, setRefundTarget] = useState<{ paymentId: string; maxCents: number } | null>(null)
  const [refundDollarsInput, setRefundDollarsInput] = useState("")
  const [refundBusy, setRefundBusy] = useState(false)
  const [receiptResendBusyPi, setReceiptResendBusyPi] = useState<string | null>(null)
  const [diagOpen, setDiagOpen] = useState(false)
  const [diagBody, setDiagBody] = useState("")
  const [diagLoading, setDiagLoading] = useState(false)
  const [customerWalletSummary, setCustomerWalletSummary] = useState<{
    availableCreditCents: number
    appliedToInvoicesCents: number
    unappliedEstimateDepositCents: number
  } | null>(null)
  const [customerWalletLoading, setCustomerWalletLoading] = useState(false)
  const [customerWalletRefresh, setCustomerWalletRefresh] = useState(0)
  const [walletApplyDollars, setWalletApplyDollars] = useState("")
  const [walletApplyBusy, setWalletApplyBusy] = useState(false)
  const [orgFinancingFlags, setOrgFinancingFlags] = useState<{
    financingEnabled: boolean
    installmentPlansEnabled: boolean
  } | null>(null)
  const [paymentPlanInfo, setPaymentPlanInfo] = useState<{
    plan: { id: string; status: string; planKind: string; totalTargetCents: number } | null
    installments: Array<{
      id: string
      sequence: number
      title: string
      dueOn: string | null
      targetCents: number
      paidCents: number
      status: string
    }>
  } | null>(null)
  const [paymentPlanLoading, setPaymentPlanLoading] = useState(false)
  const [installmentTemplate, setInstallmentTemplate] = useState("stages_25_50_25")
  const [installmentCreateBusy, setInstallmentCreateBusy] = useState(false)
  const canViewBlitzpayActivity = permissions.canEditInvoices || permissions.canViewFinancials

  const staffPreparePortionQuery = useMemo(() => {
    if (!blitzpayPricingPreview?.phase2k?.partialPayments.effective) return ""
    const c = parseUsdToCents(blitzpayStaffPortionDollars)
    if (c == null || c < 50) return ""
    return `?invoicePortionCents=${encodeURIComponent(String(c))}`
  }, [blitzpayPricingPreview?.phase2k?.partialPayments.effective, blitzpayStaffPortionDollars])

  const succeededRefundCentsByPayment = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of blitzpayRefunds) {
      if (r.status !== "succeeded") continue
      m.set(r.orgInvoicePaymentId, (m.get(r.orgInvoicePaymentId) ?? 0) + r.amountCents)
    }
    return m
  }, [blitzpayRefunds])

  const grandTotal = invoiceGrandTotalDollars(invoice)
  const totalPaid =
    invoice.totalPaidCents != null ? invoice.totalPaidCents / 100 : invoice.status === "Paid" ? grandTotal : 0
  const balance =
    invoice.balanceDueCents != null
      ? invoice.balanceDueCents / 100
      : invoice.status === "Paid"
        ? 0
        : grandTotal

  const balanceDueCents =
    invoice.balanceDueCents != null
      ? Math.max(0, invoice.balanceDueCents)
      : invoice.status === "Paid"
        ? 0
        : Math.round(Math.max(0, balance) * 100)

  const canApplyWalletCredit = permissions.canEditInvoices && permissions.canViewFinancials

  const canStartBlitzpayPay =
    (permissions.canEditInvoices || permissions.canViewFinancials) &&
    balance > 0 &&
    !invoice.isArchived &&
    invoice.status !== "Void" &&
    invoice.status !== "Draft" &&
    invoice.status !== "Paid"
  const canViewBlitzpayPayCard = permissions.canEditInvoices || permissions.canViewFinancials

  const allocLabel =
    invoice.paymentAllocationState != null
      ? paymentAllocationUiLabel(invoice.paymentAllocationState)
      : invoice.status === "Paid"
        ? "Paid in full"
        : "Unpaid"

  const [rows, setRows] = useState<OrgPaymentRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [creatorMap, setCreatorMap] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    let cancelled = false
    if (!orgId) {
      setRows([])
      setLoading(false)
      setLoadError(null)
      return () => {
        cancelled = true
      }
    }
    setLoading(true)
    setLoadError(null)
    void (async () => {
      const supabase = createBrowserSupabaseClient()
      const { data, error } = await supabase
        .from("org_invoice_payments")
        .select("id, amount_cents, paid_on, payment_method, reference, note, created_at, created_by")
        .eq("organization_id", orgId)
        .eq("invoice_id", invoice.id)
        .order("paid_on", { ascending: false })
        .order("created_at", { ascending: false })
      if (cancelled) return
      if (error) {
        setLoadError("Payment records could not be loaded. Try again or contact support if this persists.")
        setRows([])
      } else {
        setRows((data ?? []) as OrgPaymentRow[])
      }
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, invoice.id, invoice.totalPaidCents])

  useEffect(() => {
    if (!canViewBlitzpayPayCard || !orgId) {
      setBlitzpayPricingPreview(null)
      setBlitzpayUnavailableReason(null)
      return
    }
    const invoicePaid =
      invoice.status === "Paid" ||
      (invoice.balanceDueCents != null ? invoice.balanceDueCents <= 0 : balance <= 0)
    if (invoicePaid) {
      setBlitzpayPricingPreview(null)
      setBlitzpayUnavailableReason("This invoice is already paid.")
      return
    }
    const notEligible = invoice.isArchived || invoice.status === "Void" || invoice.status === "Draft" || balance <= 0
    if (notEligible) {
      setBlitzpayPricingPreview(null)
      setBlitzpayUnavailableReason("This invoice is not eligible for online payment.")
      return
    }
    let cancelled = false
    setBlitzpayUnavailableReason(null)
    void (async () => {
      try {
        const res = await fetch(
          `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/prepare-pay${staffPreparePortionQuery}`,
          { method: "GET", credentials: "include", cache: "no-store" },
        )
        const body = (await res.json()) as { pricing?: typeof blitzpayPricingPreview; error?: string; message?: string }
        if (cancelled) return
        if (res.ok) {
          const p = (body.pricing ?? null) as typeof blitzpayPricingPreview
          setBlitzpayPricingPreview(p)
          setBlitzpayUnavailableReason(null)
          const first = p?.availablePaymentMethods?.[0]?.type
          if (first === "card" || first === "us_bank_account") setBlitzpaySelectedMethod(first)
          return
        }
        setBlitzpayPricingPreview(null)
        if (body.error === "org_pay_disabled" || body.error === "feature_disabled") {
          setBlitzpayUnavailableReason("BlitzPay is not enabled for this workspace.")
        } else if (body.error === "connect_not_ready") {
          setBlitzpayUnavailableReason("Stripe onboarding is not complete.")
        } else {
          setBlitzpayUnavailableReason("This invoice is not eligible for online payment.")
        }
      } catch {
        if (!cancelled) {
          setBlitzpayPricingPreview(null)
          setBlitzpayUnavailableReason("BlitzPay is not enabled for this workspace.")
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    canViewBlitzpayPayCard,
    orgId,
    invoice.id,
    balance,
    invoice.balanceDueCents,
    invoice.status,
    invoice.isArchived,
    staffPreparePortionQuery,
  ])

  useEffect(() => {
    if (!orgId || !canViewBlitzpayActivity) {
      setBlitzpayActivity([])
      setBlitzpayActivityErr(null)
      setBlitzpayActivityLoading(false)
      return
    }
    let cancelled = false
    setBlitzpayActivityLoading(true)
    setBlitzpayActivityErr(null)
    void (async () => {
      try {
        const res = await fetch(
          `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/activity`,
          { credentials: "include", cache: "no-store" },
        )
        const body = (await res.json()) as {
          attempts?: BlitzpayActivityRow[]
          refunds?: BlitzpayRefundActivityRow[]
          disputes?: BlitzpayDisputeActivityRow[]
          collections?: typeof blitzpayCollections
          phase2k?: BlitzpayPhase2kDash | null
          outboundEmail?: { configured?: boolean }
          error?: string
          message?: string
        }
        if (cancelled) return
        if (!res.ok) {
          setBlitzpayActivityErr(body.message ?? body.error ?? "Could not load BlitzPay activity.")
          setBlitzpayActivity([])
          setBlitzpayRefunds([])
          setBlitzpayDisputes([])
          setBlitzpayCollections(null)
          setBlitzpayPhase2k(null)
          setBlitzpayOutboundEmailConfigured(false)
        } else {
          setBlitzpayActivity(body.attempts ?? [])
          setBlitzpayRefunds(body.refunds ?? [])
          setBlitzpayDisputes(body.disputes ?? [])
          setBlitzpayCollections((body.collections ?? null) as typeof blitzpayCollections)
          setBlitzpayPhase2k((body.phase2k ?? null) as BlitzpayPhase2kDash | null)
          setBlitzpayOutboundEmailConfigured(Boolean(body.outboundEmail?.configured))
        }
      } catch (e) {
        if (!cancelled) {
          setBlitzpayActivityErr(e instanceof Error ? e.message : "Could not load BlitzPay activity.")
          setBlitzpayActivity([])
          setBlitzpayRefunds([])
          setBlitzpayDisputes([])
          setBlitzpayCollections(null)
          setBlitzpayPhase2k(null)
          setBlitzpayOutboundEmailConfigured(false)
        }
      } finally {
        if (!cancelled) setBlitzpayActivityLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, invoice.id, canViewBlitzpayActivity, invoice.totalPaidCents, blitzpayActivityRefresh])

  useEffect(() => {
    if (!orgId || !invoice.customerId || !canViewBlitzpayPayCard) {
      setCustomerWalletSummary(null)
      setCustomerWalletLoading(false)
      return
    }
    if (!BLITZPAY_PI_UUID_RE.test(invoice.customerId)) {
      setCustomerWalletSummary(null)
      return
    }
    let cancelled = false
    setCustomerWalletLoading(true)
    void (async () => {
      try {
        const res = await fetch(
          `/api/organizations/${encodeURIComponent(orgId)}/customers/${encodeURIComponent(invoice.customerId)}/blitzpay/wallet`,
          { credentials: "include", cache: "no-store" },
        )
        const body = (await res.json()) as {
          availableCreditCents?: number
          appliedToInvoicesCents?: number
          unappliedEstimateDepositCents?: number
          error?: string
        }
        if (cancelled) return
        if (!res.ok) {
          setCustomerWalletSummary(null)
          return
        }
        setCustomerWalletSummary({
          availableCreditCents: Math.max(0, Math.round(Number(body.availableCreditCents ?? 0))),
          appliedToInvoicesCents: Math.max(0, Math.round(Number(body.appliedToInvoicesCents ?? 0))),
          unappliedEstimateDepositCents: Math.max(0, Math.round(Number(body.unappliedEstimateDepositCents ?? 0))),
        })
      } catch {
        if (!cancelled) setCustomerWalletSummary(null)
      } finally {
        if (!cancelled) setCustomerWalletLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, invoice.customerId, canViewBlitzpayPayCard, customerWalletRefresh])

  useEffect(() => {
    if (!orgId || !canViewBlitzpayPayCard) {
      setOrgFinancingFlags(null)
      setPaymentPlanInfo(null)
      setPaymentPlanLoading(false)
      return
    }
    let cancelled = false
    setPaymentPlanLoading(true)
    void (async () => {
      try {
        const [fsRes, ppRes] = await Promise.all([
          fetch(`/api/organizations/${encodeURIComponent(orgId)}/blitzpay/financing/summary`, {
            credentials: "include",
            cache: "no-store",
          }),
          fetch(
            `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-plan`,
            { credentials: "include", cache: "no-store" },
          ),
        ])
        const fsJson = (await fsRes.json().catch(() => ({}))) as {
          org?: { financingEnabled?: boolean; installmentPlansEnabled?: boolean }
        }
        const ppJson = (await ppRes.json().catch(() => ({}))) as {
          plan?: {
            plan: { id: string; status: string; planKind: string; totalTargetCents: number } | null
            installments: Array<{
              id: string
              sequence: number
              title: string
              dueOn: string | null
              targetCents: number
              paidCents: number
              status: string
            }>
          } | null
        }
        if (cancelled) return
        if (fsRes.ok && fsJson.org) {
          setOrgFinancingFlags({
            financingEnabled: Boolean(fsJson.org.financingEnabled),
            installmentPlansEnabled: Boolean(fsJson.org.installmentPlansEnabled),
          })
        } else {
          setOrgFinancingFlags(null)
        }
        if (ppRes.ok) setPaymentPlanInfo(ppJson.plan ?? null)
        else setPaymentPlanInfo(null)
      } finally {
        if (!cancelled) setPaymentPlanLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, invoice.id, canViewBlitzpayPayCard, blitzpayActivityRefresh])

  useEffect(() => {
    if (!diagOpen || !orgId) return
    let cancelled = false
    setDiagLoading(true)
    setDiagBody("")
    void (async () => {
      try {
        const res = await fetch(
          `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/diagnostics`,
          { credentials: "include", cache: "no-store" },
        )
        const j = (await res.json()) as unknown
        if (cancelled) return
        if (!res.ok) {
          setDiagBody(JSON.stringify(j, null, 2))
        } else {
          setDiagBody(JSON.stringify(j, null, 2))
        }
      } catch (e) {
        if (!cancelled) setDiagBody(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setDiagLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [diagOpen, orgId, invoice.id])

  const creatorIds = useMemo(
    () => [...new Set(rows.map((r) => r.created_by).filter(Boolean))] as string[],
    [rows],
  )

  useEffect(() => {
    if (!orgId || creatorIds.length === 0) {
      setCreatorMap(new Map())
      return
    }
    let cancelled = false
    void (async () => {
      const supabase = createBrowserSupabaseClient()
      const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", creatorIds)
      if (cancelled) return
      const m = new Map<string, string>()
      for (const p of (data ?? []) as Array<{ id: string; full_name: string | null; email: string | null }>) {
        m.set(p.id, (p.full_name && p.full_name.trim()) || (p.email && p.email.trim()) || "Team")
      }
      setCreatorMap(m)
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, creatorIds])

  const applyWalletToInvoice = async () => {
    const cents = parseUsdToCents(walletApplyDollars)
    if (cents == null || cents < 1 || !orgId || !invoice.customerId) {
      pushToast("Enter a valid dollar amount.", "error")
      return
    }
    setWalletApplyBusy(true)
    try {
      const idem =
        typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto ?
          globalThis.crypto.randomUUID()
        : `wallet_apply_${Date.now()}`
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/customers/${encodeURIComponent(invoice.customerId)}/blitzpay/wallet/apply-invoice`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invoiceId: invoice.id, amountCents: cents, idempotencyKey: idem }),
          credentials: "include",
        },
      )
      const body = (await res.json()) as { ok?: boolean; appliedCents?: number; error?: string; message?: string }
      if (!res.ok) {
        pushToast(body.message ?? body.error ?? "Could not apply account credit.", "error")
        return
      }
      const applied = Math.max(0, Math.round(Number(body.appliedCents ?? 0)))
      if (applied < 1) {
        pushToast("Nothing new to apply.", "success")
      } else {
        pushToast(`Applied ${fmtCurrency(applied / 100)} from customer account credit.`, "success")
      }
      setWalletApplyDollars("")
      setCustomerWalletRefresh((n) => n + 1)
      await refreshInvoices()
    } finally {
      setWalletApplyBusy(false)
    }
  }

  const createInstallmentPlan = async () => {
    if (!orgId) return
    setInstallmentCreateBusy(true)
    try {
      const idem =
        typeof globalThis.crypto !== "undefined" && "randomUUID" in globalThis.crypto ?
          globalThis.crypto.randomUUID()
        : `plan_${Date.now()}`
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-plan`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ template: installmentTemplate, idempotencyKey: idem }),
          credentials: "include",
        },
      )
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        pushToast(body.message ?? body.error ?? "Could not create installment plan.", "error")
        return
      }
      pushToast("Installment plan saved.", "success")
      setBlitzpayActivityRefresh((n) => n + 1)
      await refreshInvoices()
    } finally {
      setInstallmentCreateBusy(false)
    }
  }

  const invoiceRevenueInsights = useMemo(() => {
    if (!orgFinancingFlags) return []
    const paidCents =
      invoice.totalPaidCents != null ?
        invoice.totalPaidCents
      : invoice.status === "Paid" ?
        Math.round(grandTotal * 100)
      : 0
    return buildInvoiceRevenueAccelerationInsights({
      balanceDueCents,
      totalPaidCents: paidCents,
      orgFinancingEnabled: orgFinancingFlags.financingEnabled,
      orgInstallmentPlansEnabled: orgFinancingFlags.installmentPlansEnabled,
      hasActivePaymentPlan: Boolean(paymentPlanInfo?.plan),
    })
  }, [orgFinancingFlags, invoice.totalPaidCents, invoice.status, grandTotal, balanceDueCents, paymentPlanInfo])

  const summaryTone =
    invoice.paymentAllocationState === "paid" || invoice.paymentAllocationState === "overpaid"
      ? "success"
      : invoice.paymentAllocationState === "partial"
        ? "warning"
        : invoice.status === "Overdue"
          ? "danger"
          : "warning"

  const canViewQbFinancialSync = permissions.canViewBilling || permissions.canViewFinancials

  const [qbLoading, setQbLoading] = useState(false)
  const [qbBusy, setQbBusy] = useState<string | null>(null)
  const [qbPayload, setQbPayload] = useState<QuickBooksInvoiceSyncResponse | null>(null)
  const [qbError, setQbError] = useState<string | null>(null)

  const loadQuickBooksSync = useCallback(async () => {
    if (!orgId || !canViewQbFinancialSync) return
    setQbLoading(true)
    setQbError(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/quickbooks-sync`,
        { cache: "no-store" },
      )
      const body = (await res.json()) as QuickBooksInvoiceSyncResponse & { error?: string }
      if (!res.ok) throw new Error(body.error ?? res.statusText)
      setQbPayload(body)
    } catch (e) {
      setQbError(e instanceof Error ? e.message : String(e))
      setQbPayload(null)
    } finally {
      setQbLoading(false)
    }
  }, [orgId, invoice.id, canViewQbFinancialSync])

  useEffect(() => {
    void loadQuickBooksSync()
  }, [loadQuickBooksSync])

  async function pullQuickBooksPaymentStatus() {
    if (!orgId) return
    setQbBusy("pull")
    setQbError(null)
    try {
      const res = await fetch(`/api/organizations/${encodeURIComponent(orgId)}/integrations/quickbooks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "payments", invoiceIds: [invoice.id] }),
      })
      const body = (await res.json()) as { error?: string }
      if (!res.ok) throw new Error(body.error ?? res.statusText)
      await loadQuickBooksSync()
    } catch (e) {
      setQbError(e instanceof Error ? e.message : String(e))
    } finally {
      setQbBusy(null)
    }
  }

  async function applyQuickBooksPaid() {
    if (!orgId) return
    setQbBusy("apply")
    setQbError(null)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(orgId)}/integrations/quickbooks/apply-inbound-paid`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invoiceId: invoice.id }),
        },
      )
      const body = (await res.json()) as { error?: string; message?: string }
      if (!res.ok) throw new Error(body.message ?? body.error ?? res.statusText)
      await loadQuickBooksSync()
      void refreshInvoices()
    } catch (e) {
      setQbError(e instanceof Error ? e.message : String(e))
    } finally {
      setQbBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { label: "Invoice total", value: fmtCurrency(grandTotal), color: "text-foreground" },
          {
            label: "Amount paid",
            value: fmtCurrency(totalPaid),
            color:
              totalPaid > 0 ? "text-[color:var(--status-success)]" : "text-muted-foreground",
          },
          {
            label: "Balance due",
            value: fmtCurrency(Math.max(0, balance)),
            color:
              balance <= 0
                ? "text-muted-foreground"
                : "text-[color:var(--status-warning)]",
          },
        ].map((s) => (
          <div key={s.label} className={cn(DRAWER_NESTED_CARD, "ds-shadow-card p-3 text-center")}>
            <p className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide">{s.label}</p>
            <p className={cn("text-base font-bold tabular-nums mt-0.5", s.color)}>{s.value}</p>
          </div>
        ))}
      </div>

      {invoice.paymentAllocationState === "overpaid" ? (
        <div className="rounded-lg border border-[color:var(--status-info)]/30 bg-[color:var(--ds-info-bg)]/40 p-3 text-xs text-foreground">
          <p className="font-semibold text-[color:var(--ds-info-text)]">Credit / overpayment</p>
          <p className="text-muted-foreground mt-1 tabular-nums">
            Payments exceed the invoice total by {fmtCurrency(Math.abs(balance))}.
          </p>
        </div>
      ) : null}

      <div
        className={cn(
          "rounded-lg border p-4 flex items-center gap-3",
          summaryTone === "success" && "border-[color:var(--status-success)]/30 bg-[color:var(--status-success)]/5",
          summaryTone === "warning" && "border-[color:var(--status-warning)]/30 bg-[color:var(--status-warning)]/5",
          summaryTone === "danger" && "border-destructive/30 bg-destructive/5",
        )}
      >
        {summaryTone === "success" ? (
          <CheckCircle2 className="w-5 h-5 text-[color:var(--status-success)] shrink-0" />
        ) : (
          <AlertTriangle
            className={cn(
              "w-5 h-5 shrink-0",
              summaryTone === "danger" ? "text-destructive" : "text-[color:var(--status-warning)]",
            )}
          />
        )}
        <div>
          <p
            className={cn(
              "text-xs font-semibold",
              summaryTone === "success" && "text-[color:var(--status-success)]",
              summaryTone === "warning" && "text-[color:var(--status-warning)]",
              summaryTone === "danger" && "text-destructive",
            )}
          >
            {allocLabel}
          </p>
          <p className="text-[10px] text-muted-foreground mt-0.5">
            {invoice.status === "Overdue" && balance > 0
              ? `Overdue · due ${fmtDate(invoice.dueDate)}`
              : balance > 0
                ? `Due ${fmtDate(invoice.dueDate)}`
                : invoice.paidDate
                  ? `Last marked paid ${fmtDate(invoice.paidDate)}`
                  : "—"}
          </p>
        </div>
      </div>

      {canViewBlitzpayPayCard && orgId && invoice.customerId && BLITZPAY_PI_UUID_RE.test(invoice.customerId) ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">Customer account credit</p>
          <p className="text-[10px] text-muted-foreground">
            Spendable wallet balance and estimate deposits (deposits apply when an estimate becomes an invoice).
          </p>
          {customerWalletLoading ? (
            <p className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Loading wallet…
            </p>
          ) : customerWalletSummary ? (
            <div className="space-y-2">
              <div className="grid gap-1.5 text-[10px] text-muted-foreground sm:grid-cols-2">
                <p>
                  Available credit:{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {fmtCurrency(customerWalletSummary.availableCreditCents / 100)}
                  </span>
                </p>
                <p>
                  Remaining collectible:{" "}
                  <span className="font-semibold text-foreground tabular-nums">{fmtCurrency(balanceDueCents / 100)}</span>
                </p>
                <p className="sm:col-span-2">
                  Deposits on open estimates:{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {fmtCurrency(customerWalletSummary.unappliedEstimateDepositCents / 100)}
                  </span>
                </p>
                <p className="sm:col-span-2">
                  Applied from wallet (lifetime):{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    {fmtCurrency(customerWalletSummary.appliedToInvoicesCents / 100)}
                  </span>
                </p>
              </div>
              {canApplyWalletCredit && balanceDueCents > 0 && customerWalletSummary.availableCreditCents > 0 ? (
                <div className="flex flex-wrap items-end gap-2 pt-1 border-t border-border/60">
                  <label className="text-[10px] space-y-0.5">
                    <span className="text-muted-foreground">Apply from credit (USD)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={walletApplyDollars}
                      onChange={(e) => setWalletApplyDollars(e.target.value)}
                      className="block w-full max-w-[160px] rounded border border-border bg-background px-2 py-1 text-[11px]"
                      placeholder={`Up to ${fmtCurrency(
                        Math.min(customerWalletSummary.availableCreditCents, balanceDueCents) / 100,
                      )}`}
                    />
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-[11px]"
                    disabled={walletApplyBusy}
                    onClick={() => void applyWalletToInvoice()}
                  >
                    {walletApplyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : "Apply credit"}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-[10px] text-muted-foreground">Wallet data unavailable.</p>
          )}
        </div>
      ) : null}

      {canViewBlitzpayPayCard && orgId ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">Installment plan (BlitzPay)</p>
          <p className="text-[10px] text-muted-foreground">
            Staged schedules reference standard invoice payments; enable under Settings → Payments → Revenue
            acceleration.
          </p>
          {paymentPlanLoading ? (
            <p className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Loading plan…
            </p>
          ) : orgFinancingFlags?.installmentPlansEnabled ? (
            <div className="space-y-2">
              {paymentPlanInfo?.plan ? (
                <div className="space-y-1">
                  <p className="text-[10px] text-muted-foreground">
                    Plan {paymentPlanInfo.plan.planKind.replace(/_/g, " ")} · target{" "}
                    {fmtCurrency(paymentPlanInfo.plan.totalTargetCents / 100)}
                  </p>
                  <ul className="space-y-1 text-[10px]">
                    {paymentPlanInfo.installments.map((row) => (
                      <li key={row.id} className="flex justify-between gap-2 border-b border-border/40 pb-0.5">
                        <span>
                          #{row.sequence} {row.title}
                        </span>
                        <span className="tabular-nums shrink-0">
                          {fmtCurrency(row.targetCents / 100)} · paid {fmtCurrency(row.paidCents / 100)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-[10px] text-muted-foreground">No active installment plan on this invoice.</p>
              )}
              {canApplyWalletCredit && balanceDueCents > 0 ? (
                <div className="flex flex-wrap items-end gap-2 pt-1 border-t border-border/60">
                  <label className="text-[10px] space-y-0.5">
                    <span className="text-muted-foreground">Template</span>
                    <select
                      className="block rounded border border-border bg-background px-2 py-1 text-[11px]"
                      value={installmentTemplate}
                      onChange={(e) => setInstallmentTemplate(e.target.value)}
                    >
                      <option value="stages_25_50_25">25% / 50% / 25%</option>
                      <option value="equal_3">Three equal parts</option>
                      <option value="equal_6">Six equal parts</option>
                    </select>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-[11px]"
                    disabled={installmentCreateBusy}
                    onClick={() => void createInstallmentPlan()}
                  >
                    {installmentCreateBusy ?
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    : "Apply / replace plan"}
                  </Button>
                </div>
              ) : null}
              {invoiceRevenueInsights.length > 0 ? (
                <ul className="space-y-1 pt-1 border-t border-border/60 text-[10px] text-muted-foreground">
                  {invoiceRevenueInsights.map((i) => (
                    <li key={i.code}>
                      <span className="font-medium text-foreground">{i.title}: </span>
                      {i.detail}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <p className="text-[10px] text-muted-foreground">Installment plans are disabled for this workspace.</p>
          )}
        </div>
      ) : null}

      {canViewBlitzpayPayCard && orgId ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">BlitzPay</p>
          <p className="text-[10px] text-muted-foreground">
            Let customers pay this invoice online through secure hosted checkout.
          </p>
          {blitzpayPricingPreview ? (
            <div className="rounded-md border border-border/80 p-2 space-y-1 text-[10px]">
              {blitzpayPricingPreview.availablePaymentMethods && blitzpayPricingPreview.availablePaymentMethods.length > 0 ? (
                <div className="space-y-1 pb-1">
                  <p className="text-muted-foreground">Payment method</p>
                  <div className="flex flex-wrap gap-1.5">
                    {blitzpayPricingPreview.availablePaymentMethods.map((m) => (
                      <button
                        key={m.type}
                        type="button"
                        className={cn(
                          "rounded border px-2 py-0.5",
                          blitzpaySelectedMethod === m.type ? "border-primary text-primary" : "border-border text-foreground",
                        )}
                        onClick={() => setBlitzpaySelectedMethod(m.type)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {blitzpayPricingPreview.phase2k?.partialPayments.effective ? (
                <label className="block space-y-0.5 pb-1">
                  <span className="text-muted-foreground">Pay toward invoice (optional)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={blitzpayStaffPortionDollars}
                    onChange={(e) => setBlitzpayStaffPortionDollars(e.target.value)}
                    className="w-full max-w-[220px] rounded border border-border bg-background px-2 py-1 text-[11px]"
                    placeholder={`Full balance (${fmtCurrency(blitzpayPricingPreview.invoiceBalanceCents / 100)})`}
                  />
                  <span className="text-[10px] text-muted-foreground">
                    Min. {fmtCurrency((blitzpayPricingPreview.phase2k?.partialPayments.minCents ?? 50) / 100)} when paying
                    less than full balance.
                  </span>
                </label>
              ) : null}
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Invoice balance</span>
                <span className="text-foreground">{fmtCurrency(blitzpayPricingPreview.invoiceBalanceCents / 100)}</span>
              </div>
              {blitzpayPricingPreview.paymentTowardInvoiceCents != null &&
              blitzpayPricingPreview.paymentTowardInvoiceCents !== blitzpayPricingPreview.invoiceBalanceCents ? (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>This checkout toward invoice</span>
                  <span className="text-foreground">{fmtCurrency(blitzpayPricingPreview.paymentTowardInvoiceCents / 100)}</span>
                </div>
              ) : null}
              {blitzpayPricingPreview.remainingBalanceAfterPaymentCents != null &&
              blitzpayPricingPreview.paymentTowardInvoiceCents != null &&
              blitzpayPricingPreview.paymentTowardInvoiceCents < blitzpayPricingPreview.invoiceBalanceCents ? (
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Est. remaining after this payment</span>
                  <span className="text-foreground">
                    {fmtCurrency(blitzpayPricingPreview.remainingBalanceAfterPaymentCents / 100)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between text-muted-foreground">
                <span>Processing fee</span>
                <span className="text-foreground">
                  {fmtCurrency(
                    (blitzpayPricingPreview.availablePaymentMethods?.find((m) => m.type === blitzpaySelectedMethod)
                      ?.convenienceFeeCents ?? blitzpayPricingPreview.convenienceFeeCents) / 100,
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between font-semibold text-foreground">
                <span>Total charged</span>
                <span>
                  {fmtCurrency(
                    (blitzpayPricingPreview.availablePaymentMethods?.find((m) => m.type === blitzpaySelectedMethod)
                      ?.totalChargeCents ?? blitzpayPricingPreview.totalChargeCents) / 100,
                  )}
                </span>
              </div>
              <p className="text-muted-foreground">
                {(blitzpayPricingPreview.availablePaymentMethods?.find((m) => m.type === blitzpaySelectedMethod)
                  ?.convenienceFeeCents ?? blitzpayPricingPreview.convenienceFeeCents) > 0
                  ? (blitzpayPricingPreview.availablePaymentMethods?.find((m) => m.type === blitzpaySelectedMethod)
                      ?.disclosureCopy ?? blitzpayPricingPreview.disclosureCopy)
                  : "Merchant is absorbing processing costs for this payment."}
              </p>
              {blitzpaySelectedMethod === "us_bank_account" ? (
                <p className="text-muted-foreground">
                  {blitzpayPricingPreview.availablePaymentMethods?.find((m) => m.type === "us_bank_account")?.timelineCopy ??
                    "ACH payments can take multiple business days to settle."}
                </p>
              ) : null}
            </div>
          ) : null}
          {blitzpayUnavailableReason ? (
            <p className="text-[11px] text-muted-foreground">{blitzpayUnavailableReason}</p>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 text-[11px] gap-1.5"
              disabled={blitzpayBusy}
              onClick={() => {
                void (async () => {
                  setBlitzpayBusy(true)
                  try {
                    const res = await fetch(
                      `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/prepare-pay`,
                      {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          paymentMethodType: blitzpaySelectedMethod,
                          ...(() => {
                            if (!blitzpayPricingPreview?.phase2k?.partialPayments.effective) return {}
                            const c = parseUsdToCents(blitzpayStaffPortionDollars)
                            return c != null && c >= 50 ? { invoicePortionCents: c } : {}
                          })(),
                        }),
                      },
                    )
                    const body = (await res.json()) as { error?: string; message?: string; url?: string }
                    if (!res.ok) {
                      pushToast(body.message ?? body.error ?? "Could not start BlitzPay checkout.", "error")
                      return
                    }
                    if (body.url) {
                      window.location.assign(body.url)
                    } else {
                      pushToast("Checkout URL missing.", "error")
                    }
                  } catch (e) {
                    pushToast(e instanceof Error ? e.message : "Network error.", "error")
                  } finally {
                    setBlitzpayBusy(false)
                  }
                })()
              }}
            >
              {blitzpayBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
              Pay with BlitzPay (hosted)
            </Button>
          )}
        </div>
      ) : null}

      {canViewBlitzpayActivity && orgId && blitzpayPhase2k ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">BlitzPay autopay &amp; schedules</p>
          <p className="text-[10px] text-muted-foreground leading-snug">
            Saved profile and customer authorization for future off-session charges. Scheduled rows run through Stripe on the
            saved default payment method.
          </p>
          <div className="text-[10px] space-y-1 rounded-md border border-border/80 p-2">
            <p>
              <span className="text-muted-foreground">Saved payment profile: </span>
              <span className="font-medium text-foreground">{blitzpayPhase2k.savedPaymentProfile ? "On file" : "Not on file"}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Future payment authorization: </span>
              <span className="font-medium text-foreground">
                {blitzpayPhase2k.autopayAuthorization.status === "active" ? "Active" : "Not active"}
                {blitzpayPhase2k.autopayAuthorization.methodType ?
                  ` (${blitzpayPhase2k.autopayAuthorization.methodType.replace(/_/g, " ")})`
                : ""}
              </span>
              {blitzpayPhase2k.autopayAuthorization.consentAt ?
                <span className="text-muted-foreground"> · consented {fmtDate(blitzpayPhase2k.autopayAuthorization.consentAt)}</span>
              : null}
            </p>
            {(permissions.canEditInvoices || permissions.canViewFinancials) &&
            blitzpayPhase2k.autopayAuthorization.status === "active" &&
            invoice.customerId ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[10px] mt-1"
                disabled={blitzpayRevokeAutopayBusy}
                onClick={() => {
                  void (async () => {
                    setBlitzpayRevokeAutopayBusy(true)
                    try {
                      const res = await fetch(
                        `/api/organizations/${encodeURIComponent(orgId)}/customers/${encodeURIComponent(invoice.customerId)}/blitzpay/revoke-autopay`,
                        { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" } },
                      )
                      const body = (await res.json()) as { error?: string; message?: string }
                      if (!res.ok) {
                        pushToast(body.message ?? body.error ?? "Could not revoke authorization.", "error")
                        return
                      }
                      pushToast("Future payment authorization revoked for this customer.", "success")
                      setBlitzpayActivityRefresh((n) => n + 1)
                    } catch (e) {
                      pushToast(e instanceof Error ? e.message : "Network error.", "error")
                    } finally {
                      setBlitzpayRevokeAutopayBusy(false)
                    }
                  })()
                }}
              >
                {blitzpayRevokeAutopayBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                Revoke customer authorization
              </Button>
            ) : null}
          </div>
          {blitzpayPhase2k.scheduled.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold text-foreground">Pending / processing schedules</p>
              <ul className="space-y-1 text-[10px]">
                {blitzpayPhase2k.scheduled.map((s) => (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/60 px-2 py-1"
                  >
                    <span className="text-muted-foreground">
                      {new Date(s.scheduledFor).toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}{" "}
                      · {fmtCurrency(s.invoicePortionCents / 100)} · {s.status}
                    </span>
                    {permissions.canEditInvoices && s.status === "pending" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
                        disabled={blitzpayScheduleCancelBusy === s.id}
                        onClick={() => {
                          void (async () => {
                            setBlitzpayScheduleCancelBusy(s.id)
                            try {
                              const res = await fetch(
                                `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/scheduled-payments/${encodeURIComponent(s.id)}?reason=staff_cancelled`,
                                { method: "DELETE", credentials: "include" },
                              )
                              const body = (await res.json()) as { error?: string; message?: string }
                              if (!res.ok) {
                                pushToast(body.message ?? body.error ?? "Could not cancel schedule.", "error")
                                return
                              }
                              pushToast("Scheduled payment cancelled.", "success")
                              setBlitzpayActivityRefresh((n) => n + 1)
                            } catch (e) {
                              pushToast(e instanceof Error ? e.message : "Network error.", "error")
                            } finally {
                              setBlitzpayScheduleCancelBusy(null)
                            }
                          })()
                        }}
                      >
                        {blitzpayScheduleCancelBusy === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Cancel"}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[10px] text-muted-foreground">No upcoming scheduled payments for this invoice.</p>
          )}
          {blitzpayPhase2k.blitzpayPartialPaymentHistory.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold text-foreground">Recent BlitzPay card/ACH portions (reference only)</p>
              <ul className="text-[10px] text-muted-foreground space-y-0.5">
                {blitzpayPhase2k.blitzpayPartialPaymentHistory.slice(0, 8).map((h, i) => (
                  <li key={`${h.paidOn}-${i}`}>
                    {fmtDate(h.paidOn)} · {fmtCurrency(h.amountCents / 100)}
                    {h.referenceDisplay ? ` · ${h.referenceDisplay}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {(permissions.canEditInvoices || permissions.canViewFinancials) &&
          blitzpayPhase2k.scheduledPaymentsEnabled &&
          blitzpayPhase2k.savedPaymentProfile &&
          blitzpayPhase2k.autopayAuthorization.status === "active" &&
          canStartBlitzpayPay ? (
            <div className="rounded-md border border-dashed border-border p-2 space-y-2 text-[10px]">
              <p className="font-semibold text-foreground">Schedule payment (staff)</p>
              {staffSchedMsg ? <p className="text-destructive">{staffSchedMsg}</p> : null}
              <label className="block space-y-0.5">
                <span className="text-muted-foreground">Run on (local)</span>
                <input
                  type="datetime-local"
                  value={staffSchedForLocal}
                  onChange={(e) => setStaffSchedForLocal(e.target.value)}
                  className="w-full max-w-[220px] rounded border border-border bg-background px-2 py-1 text-[11px]"
                />
              </label>
              <label className="block space-y-0.5">
                <span className="text-muted-foreground">Amount (blank = full balance)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={fmtCurrency(balance)}
                  value={staffSchedPortionDollars}
                  onChange={(e) => setStaffSchedPortionDollars(e.target.value)}
                  className="w-full max-w-[220px] rounded border border-border bg-background px-2 py-1 text-[11px]"
                />
              </label>
              <label className="flex items-start gap-2 leading-snug cursor-pointer text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={staffSchedConsent}
                  onChange={(e) => setStaffSchedConsent(e.target.checked)}
                />
                <span>Customer consents to this one-time scheduled charge on the date above using their saved payment method.</span>
              </label>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 text-[10px] gap-1"
                disabled={staffSchedBusy || !staffSchedForLocal.trim() || !staffSchedConsent}
                onClick={() => {
                  setStaffSchedMsg(null)
                  void (async () => {
                    setStaffSchedBusy(true)
                    try {
                      const when = new Date(staffSchedForLocal)
                      if (!Number.isFinite(when.getTime())) {
                        setStaffSchedMsg("Invalid schedule time.")
                        return
                      }
                      const centsBal = Math.round(balance * 100)
                      const parsed = parseUsdToCents(staffSchedPortionDollars)
                      const portion = parsed != null && parsed >= 50 ? parsed : centsBal >= 50 ? centsBal : 0
                      const res = await fetch(
                        `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/scheduled-payments`,
                        {
                          method: "POST",
                          credentials: "include",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            scheduledFor: when.toISOString(),
                            invoicePortionCents: portion,
                            scheduleConsentAcknowledged: true,
                          }),
                        },
                      )
                      const body = (await res.json()) as { error?: string; message?: string }
                      if (!res.ok) {
                        setStaffSchedMsg(body.message ?? body.error ?? "Could not create schedule.")
                        return
                      }
                      pushToast("Scheduled payment saved.", "success")
                      setStaffSchedForLocal("")
                      setStaffSchedPortionDollars("")
                      setStaffSchedConsent(false)
                      setBlitzpayActivityRefresh((n) => n + 1)
                    } catch (e) {
                      setStaffSchedMsg(e instanceof Error ? e.message : "Network error.")
                    } finally {
                      setStaffSchedBusy(false)
                    }
                  })()
                }}
              >
                {staffSchedBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Clock className="w-3 h-3" />}
                Create schedule
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {canViewBlitzpayActivity && orgId ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">BlitzPay online attempts</p>
          <p className="text-[10px] text-muted-foreground leading-snug">
            Hosted Checkout sessions for this invoice. Status comes from Stripe via webhooks — use this when helping a
            customer who paid from the portal or from staff.
          </p>
          {!blitzpayOutboundEmailConfigured ? (
            <p className="text-[10px] text-muted-foreground border border-dashed border-border rounded-md px-2 py-1.5">
              Automatic payment receipts email customers when outbound mail is configured. Resend receipt is available
              here once <span className="font-mono">RESEND_API_KEY</span> and{" "}
              <span className="font-mono">EMAIL_FROM_ADDRESS</span> are set on the server.
            </p>
          ) : null}
          {blitzpayActivityLoading ? (
            <p className="text-[10px] text-muted-foreground flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" /> Loading…
            </p>
          ) : blitzpayActivityErr ? (
            <p className="text-[11px] text-destructive">{blitzpayActivityErr}</p>
          ) : blitzpayActivity.length === 0 ? (
            <p className="text-[10px] text-muted-foreground">No BlitzPay Checkout attempts for this invoice yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-border bg-muted/30 text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-2 py-1.5 font-semibold">When</th>
                    <th className="px-2 py-1.5 font-semibold">Source</th>
                    <th className="px-2 py-1.5 font-semibold">Status</th>
                    <th className="px-2 py-1.5 font-semibold text-right">Amount</th>
                    <th className="px-2 py-1.5 font-semibold hidden sm:table-cell">Correlation</th>
                    {blitzpayOutboundEmailConfigured ? (
                      <th className="px-2 py-1.5 font-semibold text-right">Receipt</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {blitzpayActivity.map((a) => {
                    const src =
                      a.attemptChannel === "scheduled_off_session" ? "Scheduled payment"
                      : a.paymentSource === "customer_portal" ? "Customer portal"
                      : "Staff (dashboard)"
                    const stLabel =
                      a.displayStatus === "succeeded"
                        ? "Succeeded"
                        : a.displayStatus === "failed"
                          ? "Failed"
                          : a.displayStatus === "canceled"
                            ? "Canceled"
                            : a.displayStatus === "expired"
                              ? "Expired"
                              : "Pending"
                    const corr =
                      [a.checkoutSessionTail ? `cs…${a.checkoutSessionTail}` : null, a.stripePiTail ? `pi…${a.stripePiTail}` : null]
                        .filter(Boolean)
                        .join(" · ") || "—"
                    const canResendReceipt =
                      blitzpayOutboundEmailConfigured &&
                      a.displayStatus === "succeeded" &&
                      typeof a.blitzpayPaymentIntentId === "string" &&
                      BLITZPAY_PI_UUID_RE.test(a.blitzpayPaymentIntentId)
                    return (
                      <tr key={`${a.attemptNo}-${a.createdAt}`} className="border-b border-border last:border-0">
                        <td className="px-2 py-1.5 whitespace-nowrap text-foreground">
                          {new Date(a.createdAt).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">{src}</td>
                        <td className="px-2 py-1.5">
                          <span
                            className={cn(
                              "font-medium",
                              a.displayStatus === "succeeded" && "text-[color:var(--status-success)]",
                              a.displayStatus === "failed" && "text-destructive",
                              (a.displayStatus === "pending" || a.displayStatus === "expired") &&
                                "text-[color:var(--status-warning)]",
                              a.displayStatus === "canceled" && "text-muted-foreground",
                            )}
                          >
                            {stLabel}
                          </span>
                          {a.failureCode && a.displayStatus === "failed" ? (
                            <span className="block text-[10px] text-muted-foreground truncate max-w-[140px]">
                              {a.failureCode}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums font-medium text-foreground">
                          {a.amountCents != null ?
                            fmtCurrency(a.amountCents / 100)
                          : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground hidden sm:table-cell font-mono text-[10px]">
                          {corr}
                        </td>
                        {blitzpayOutboundEmailConfigured ? (
                          <td className="px-2 py-1.5 text-right whitespace-nowrap">
                            {canResendReceipt && a.blitzpayPaymentIntentId && orgId ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[10px] font-medium"
                                disabled={receiptResendBusyPi === a.blitzpayPaymentIntentId}
                                onClick={() => {
                                  void (async () => {
                                    setReceiptResendBusyPi(a.blitzpayPaymentIntentId)
                                    try {
                                      const res = await fetch(
                                        `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/resend-receipt`,
                                        {
                                          method: "POST",
                                          credentials: "include",
                                          headers: { "Content-Type": "application/json" },
                                          body: JSON.stringify({
                                            blitzpayPaymentIntentInternalId: a.blitzpayPaymentIntentId,
                                          }),
                                        },
                                      )
                                      const j = (await res.json()) as { error?: string; message?: string }
                                      if (!res.ok) {
                                        pushToast(j.message ?? j.error ?? "Could not resend receipt.", "error")
                                        return
                                      }
                                      pushToast("Receipt email sent.", "success")
                                    } catch (e) {
                                      pushToast(e instanceof Error ? e.message : "Network error.", "error")
                                    } finally {
                                      setReceiptResendBusyPi(null)
                                    }
                                  })()
                                }}
                              >
                                {receiptResendBusyPi === a.blitzpayPaymentIntentId ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  "Resend"
                                )}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                        ) : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="rounded-md border border-border p-2 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold">Collections automation</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-[10px]"
                disabled={blitzpayPaymentLinkBusy}
                onClick={() => {
                  void (async () => {
                    if (!orgId) return
                    setBlitzpayPaymentLinkBusy(true)
                    try {
                      const res = await fetch(
                        `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-link`,
                        { method: "POST", credentials: "include" },
                      )
                      const body = (await res.json()) as { link?: { url?: string }; message?: string; error?: string }
                      if (!res.ok || !body.link?.url) {
                        pushToast(body.message ?? body.error ?? "Could not create payment link.", "error")
                        return
                      }
                      await navigator.clipboard.writeText(body.link.url)
                      pushToast("Payment link copied.")
                    } catch (e) {
                      pushToast(e instanceof Error ? e.message : "Could not copy payment link.", "error")
                    } finally {
                      setBlitzpayPaymentLinkBusy(false)
                    }
                  })()
                }}
              >
                {blitzpayPaymentLinkBusy ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                Copy payment link
              </Button>
            </div>
            {blitzpayCollections?.paymentLinks && blitzpayCollections.paymentLinks.length > 0 ? (
              <div className="space-y-1 pt-1 border-t border-border">
                <p className="text-[10px] font-medium text-muted-foreground">Payment links (staff)</p>
                <ul className="space-y-1.5">
                  {blitzpayCollections.paymentLinks.map((pl) => {
                    const busyKey = (a: string) => blitzpayLinkCtlBusy === `${pl.id}:${a}`
                    const canCtl = permissions.canEditInvoices && pl.status === "active"
                    return (
                      <li
                        key={pl.id}
                        className="flex flex-col gap-1 rounded border border-border/80 bg-muted/20 px-2 py-1.5 text-[10px]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="text-muted-foreground">
                            {new Date(pl.createdAt).toLocaleString(undefined, {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}{" "}
                            · <span className="font-medium text-foreground">{pl.status}</span>
                            {pl.useCount > 0 ? ` · opened ${pl.useCount}×` : ""}
                          </span>
                        </div>
                        {canCtl ? (
                          <div className="flex flex-wrap gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-[9px]"
                              disabled={busyKey("revoke")}
                              onClick={() => {
                                void (async () => {
                                  if (!orgId) return
                                  setBlitzpayLinkCtlBusy(`${pl.id}:revoke`)
                                  try {
                                    const res = await fetch(
                                      `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-links/${encodeURIComponent(pl.id)}`,
                                      {
                                        method: "POST",
                                        credentials: "include",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ action: "revoke" }),
                                      },
                                    )
                                    const j = (await res.json()) as { error?: string; message?: string }
                                    if (!res.ok) {
                                      pushToast(j.message ?? j.error ?? "Could not revoke link.", "error")
                                      return
                                    }
                                    pushToast("Payment link revoked.", "success")
                                    setBlitzpayActivityRefresh((n) => n + 1)
                                  } catch (e) {
                                    pushToast(e instanceof Error ? e.message : "Network error.", "error")
                                  } finally {
                                    setBlitzpayLinkCtlBusy(null)
                                  }
                                })()
                              }}
                            >
                              {busyKey("revoke") ? <Loader2 className="w-3 h-3 animate-spin" /> : "Revoke"}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-[9px]"
                              disabled={busyKey("expire")}
                              onClick={() => {
                                void (async () => {
                                  if (!orgId) return
                                  setBlitzpayLinkCtlBusy(`${pl.id}:expire`)
                                  try {
                                    const res = await fetch(
                                      `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-links/${encodeURIComponent(pl.id)}`,
                                      {
                                        method: "POST",
                                        credentials: "include",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ action: "expire" }),
                                      },
                                    )
                                    const j = (await res.json()) as { error?: string; message?: string }
                                    if (!res.ok) {
                                      pushToast(j.message ?? j.error ?? "Could not expire link.", "error")
                                      return
                                    }
                                    pushToast("Payment link expired.", "success")
                                    setBlitzpayActivityRefresh((n) => n + 1)
                                  } catch (e) {
                                    pushToast(e instanceof Error ? e.message : "Network error.", "error")
                                  } finally {
                                    setBlitzpayLinkCtlBusy(null)
                                  }
                                })()
                              }}
                            >
                              {busyKey("expire") ? <Loader2 className="w-3 h-3 animate-spin" /> : "Expire"}
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-6 px-2 text-[9px]"
                              disabled={busyKey("regenerate")}
                              onClick={() => {
                                void (async () => {
                                  if (!orgId) return
                                  setBlitzpayLinkCtlBusy(`${pl.id}:regenerate`)
                                  try {
                                    const res = await fetch(
                                      `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/payment-links/${encodeURIComponent(pl.id)}`,
                                      {
                                        method: "POST",
                                        credentials: "include",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ action: "regenerate" }),
                                      },
                                    )
                                    const body = (await res.json()) as {
                                      link?: { url?: string }
                                      error?: string
                                      message?: string
                                    }
                                    if (!res.ok || !body.link?.url) {
                                      pushToast(body.message ?? body.error ?? "Could not regenerate link.", "error")
                                      return
                                    }
                                    await navigator.clipboard.writeText(body.link.url)
                                    pushToast("New payment link copied (previous link expired).", "success")
                                    setBlitzpayActivityRefresh((n) => n + 1)
                                  } catch (e) {
                                    pushToast(e instanceof Error ? e.message : "Network error.", "error")
                                  } finally {
                                    setBlitzpayLinkCtlBusy(null)
                                  }
                                })()
                              }}
                            >
                              {busyKey("regenerate") ? <Loader2 className="w-3 h-3 animate-spin" /> : "Regenerate"}
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
                <p className="text-[9px] text-muted-foreground leading-snug">
                  Raw link tokens are never shown after creation; regenerate returns a one-time URL to your clipboard.
                </p>
              </div>
            ) : null}
            {blitzpayCollections?.recoveryCase ? (
              <p className="text-[10px] text-muted-foreground">
                Recovery stage: <span className="text-foreground">{blitzpayCollections.recoveryCase.stage}</span> · status{" "}
                <span className="text-foreground">{blitzpayCollections.recoveryCase.status}</span>
                {blitzpayCollections.recoveryCase.lastAttemptStatus ?
                  ` · last attempt ${blitzpayCollections.recoveryCase.lastAttemptStatus}`
                : ""}
              </p>
            ) : (
              <p className="text-[10px] text-muted-foreground">No recovery case yet.</p>
            )}
            {blitzpayCollections?.reminders && blitzpayCollections.reminders.length > 0 ? (
              <p className="text-[10px] text-muted-foreground">
                Last reminder: {blitzpayCollections.reminders[0].kind} ({blitzpayCollections.reminders[0].status}) at{" "}
                {fmtDateTime(blitzpayCollections.reminders[0].scheduledFor)}
              </p>
            ) : (
              <p className="text-[10px] text-muted-foreground">No reminder history yet.</p>
            )}
            {blitzpayCollections?.insights && blitzpayCollections.insights.length > 0 ? (
              <div className="space-y-1 pt-1">
                <p className="text-[10px] font-medium text-muted-foreground">Collections insights</p>
                {blitzpayCollections.insights.slice(0, 3).map((i) => (
                  <p key={i.key} className="text-[10px] text-muted-foreground">
                    <span className="text-foreground">{i.title}:</span> {i.detail}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {canViewBlitzpayActivity && orgId && blitzpayDisputes.length > 0 ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-border")}>
          <p className="text-xs font-semibold">Card disputes (BlitzPay)</p>
          <p className="text-[10px] text-muted-foreground leading-snug">
            Internal visibility only — no evidence submission workflow yet.
          </p>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-2 py-1.5 font-semibold">Opened</th>
                  <th className="px-2 py-1.5 font-semibold">Status</th>
                  <th className="px-2 py-1.5 font-semibold text-right">Amount</th>
                  <th className="px-2 py-1.5 font-semibold hidden sm:table-cell">Correlation</th>
                </tr>
              </thead>
              <tbody>
                {blitzpayDisputes.map((d) => (
                  <tr key={d.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-1.5 whitespace-nowrap text-foreground">
                      {d.openedAt ?
                        new Date(d.openedAt).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })
                      : "—"}
                    </td>
                    <td className="px-2 py-1.5 text-muted-foreground">{d.status}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums font-medium text-foreground">
                      {fmtCurrency(d.amountCents / 100)}
                    </td>
                    <td className="px-2 py-1.5 text-muted-foreground hidden sm:table-cell font-mono text-[10px]">
                      dp…{d.stripeDisputeIdTail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {canViewBlitzpayActivity && orgId ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-[11px]"
            onClick={() => setDiagOpen(true)}
          >
            BlitzPay diagnostics
          </Button>
        </div>
      ) : null}

      {canViewQbFinancialSync ? (
        <div className={cn(DRAWER_NESTED_CARD, "p-3 space-y-2 border-[color:var(--ds-info-border)]/40")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold">QuickBooks</p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px] gap-1"
                disabled={qbLoading || qbBusy !== null || !orgId}
                onClick={() => void loadQuickBooksSync()}
              >
                {qbLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                Refresh
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 text-[11px] gap-1"
                disabled={qbBusy !== null || !orgId || !qbPayload?.connected || qbPayload?.connectionNeedsAttention}
                onClick={() => void pullQuickBooksPaymentStatus()}
              >
                {qbBusy === "pull" ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                Pull payment status
              </Button>
            </div>
          </div>
          {qbError ? (
            <p className="text-[11px] text-destructive">{qbError}</p>
          ) : null}
          {qbLoading && !qbPayload ? (
            <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" /> Loading QuickBooks sync…
            </p>
          ) : null}
          {qbPayload && !qbPayload.connected && !qbPayload.connectionNeedsAttention ? (
            <p className="text-[11px] text-muted-foreground">QuickBooks is not connected for this workspace.</p>
          ) : null}
          {qbPayload?.connectionNeedsAttention ? (
            <p className="text-[11px] text-[color:var(--status-warning)] border border-[color:var(--status-warning)]/30 rounded-md px-2 py-1.5 bg-[color:var(--status-warning)]/5">
              QuickBooks needs attention (authorization may have expired). Open Settings → Integrations → QuickBooks to
              disconnect and connect again.
            </p>
          ) : null}
          {qbPayload?.integrationHealth ? (
            <div className="text-[10px] text-muted-foreground space-y-0.5">
              <p>
                Sync health:{" "}
                <span className="font-medium text-foreground capitalize">{qbPayload.integrationHealth.syncHealth}</span>
              </p>
              <p className="tabular-nums">
                Last success:{" "}
                {qbPayload.integrationHealth.lastSuccessfulSyncAt
                  ? new Date(qbPayload.integrationHealth.lastSuccessfulSyncAt).toLocaleString()
                  : "—"}
              </p>
              {qbPayload.integrationHealth.lastSyncError ? (
                <p className="text-destructive">{qbPayload.integrationHealth.lastSyncError}</p>
              ) : null}
            </div>
          ) : null}
          {qbPayload?.invoice ? (
            <div className="text-[11px] space-y-1 border-t border-border pt-2">
              <p>
                <span className="text-muted-foreground">Invoice in QuickBooks:</span>{" "}
                <span className="font-mono">{qbPayload.invoice.quickBooksInvoiceId}</span> ·{" "}
                <span className="capitalize">{qbPayload.invoice.syncStatus}</span>
              </p>
              {qbPayload.invoice.lastError ? (
                <p className="text-destructive">{qbPayload.invoice.lastError}</p>
              ) : null}
              {qbPayload.invoice.inbound ? (
                <div className="rounded-md bg-muted/40 px-2 py-1.5 space-y-1">
                  <p className="text-muted-foreground">
                    Payment status (last check{" "}
                    {new Date(qbPayload.invoice.inbound.checkedAt).toLocaleString()}):{" "}
                    {qbPayload.invoice.inbound.qbFullyPaid
                      ? "QuickBooks shows paid in full."
                      : qbPayload.invoice.inbound.qbPartiallyPaid
                        ? "QuickBooks shows a partial payment / open balance."
                        : "No mismatch detected or not applicable."}
                  </p>
                  {qbPayload.invoice.inbound.reviewState === "needs_review" && qbPayload.invoice.inbound.reviewReason ? (
                    <p className="text-[color:var(--status-warning)] font-medium">
                      Needs review — {qbPayload.invoice.inbound.reviewReason}
                    </p>
                  ) : null}
                  {qbPayload.invoice.inbound.reviewState === "apply_available" ? (
                    <p className="text-[color:var(--status-success)]">
                      You can mark this invoice paid in EQUIP:OPS to match QuickBooks (no recorded payments here).
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-muted-foreground">Run “Pull payment status” to compare balances.</p>
              )}
              {qbPayload.invoice.inbound?.reviewState === "apply_available" ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-[11px] mt-1"
                  disabled={qbBusy !== null}
                  onClick={() => void applyQuickBooksPaid()}
                >
                  {qbBusy === "apply" ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  Mark paid in EQUIP:OPS (from QuickBooks)
                </Button>
              ) : null}
            </div>
          ) : qbPayload?.connected && !qbPayload?.connectionNeedsAttention ? (
            <p className="text-[11px] text-muted-foreground">This invoice has not been exported to QuickBooks yet.</p>
          ) : null}
          {qbPayload?.payments?.length ? (
            <div className="text-[11px] border-t border-border pt-2 space-y-1">
              <p className="font-medium text-foreground">Recorded payments vs QuickBooks</p>
              <ul className="space-y-0.5">
                {qbPayload.payments.map((p) => (
                  <li key={p.paymentId} className="flex flex-wrap justify-between gap-2 text-muted-foreground">
                    <span className="font-mono text-[10px]">{p.paymentId.slice(0, 8)}…</span>
                    <span className="capitalize">
                      {p.quickBooks.state === "not_tracked"
                        ? "Not exported"
                        : `QB mapping: ${p.quickBooks.state}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      <Section title="Recorded payments">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading payments…
          </div>
        ) : loadError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-4 text-xs text-destructive">
            {loadError}
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-10 text-center px-3">
            <CreditCard className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
            <p className="text-sm font-medium text-muted-foreground">No payments recorded yet</p>
            <p className="text-xs text-muted-foreground/70 mt-1 max-w-sm mx-auto">
              {canEditPayments
                ? "Use Record payment in the toolbar to log a check, ACH, card, or other manual payment."
                : "Payments will appear here when recorded by billing staff."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-left text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Method</th>
                  <th className="px-3 py-2 font-semibold text-right">Amount</th>
                  <th className="px-3 py-2 font-semibold hidden sm:table-cell">Reference</th>
                  <th className="px-3 py-2 font-semibold hidden md:table-cell">Recorded by</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const refRaw = (r.reference ?? "").trim()
                  const isBlitz = refRaw.startsWith("blitzpay_pi:")
                  const refundedCents = succeededRefundCentsByPayment.get(r.id) ?? 0
                  const remainingCents = Math.max(0, Math.round(Number(r.amount_cents)) - refundedCents)
                  return (
                    <Fragment key={r.id}>
                      <tr className="border-b border-border last:border-0">
                        <td className="px-3 py-2 text-foreground whitespace-nowrap">
                          {fmtDate(String(r.paid_on).slice(0, 10))}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{formatPaymentMethodDb(r.payment_method)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-foreground">
                          {fmtCurrency(r.amount_cents / 100)}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground hidden sm:table-cell max-w-[140px] truncate">
                          {isBlitz ? "BlitzPay (online)" : refRaw || "—"}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground hidden md:table-cell">
                          {r.created_by ? creatorMap.get(r.created_by) ?? "—" : "—"}
                        </td>
                      </tr>
                      {isBlitz && canViewBlitzpayActivity ? (
                        <tr className="border-b border-border bg-muted/15 last:border-0">
                          <td colSpan={5} className="px-3 py-2 text-[10px] text-muted-foreground">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                Refunded (BlitzPay):{" "}
                                <strong className="text-foreground tabular-nums">
                                  {fmtCurrency(refundedCents / 100)}
                                </strong>
                                {" · "}
                                Remaining refundable:{" "}
                                <strong className="text-foreground tabular-nums">
                                  {fmtCurrency(remainingCents / 100)}
                                </strong>
                              </span>
                              {remainingCents > 0 ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  className="h-7 text-[11px]"
                                  onClick={() => {
                                    setRefundDollarsInput((remainingCents / 100).toFixed(2))
                                    setRefundTarget({ paymentId: r.id, maxCents: remainingCents })
                                  }}
                                >
                                  Refund…
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {rows.some((r) => r.note?.trim()) ? (
              <div className="border-t border-border px-3 py-2 space-y-2 bg-muted/10">
                {rows
                  .filter((r) => r.note?.trim())
                  .map((r) => (
                    <p key={`n-${r.id}`} className="text-[10px] text-muted-foreground">
                      <span className="font-medium text-foreground">{fmtDate(String(r.paid_on).slice(0, 10))}:</span>{" "}
                      {r.note}
                    </p>
                  ))}
              </div>
            ) : null}
          </div>
        )}
      </Section>

      <AlertDialog open={diagOpen} onOpenChange={setDiagOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>BlitzPay diagnostics</AlertDialogTitle>
            <AlertDialogDescription>
              PaymentIntent mirror, recent webhook inbox rows for this Connect account, refunds, disputes, and
              lightweight org reporting totals (optionally scoped with <span className="font-mono">?since=</span> ISO
              time).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-6 pb-2">
            {diagLoading ? (
              <p className="text-xs text-muted-foreground flex items-center gap-2">
                <Loader2 className="w-3 h-3 animate-spin" /> Loading…
              </p>
            ) : (
              <pre className="max-h-[min(420px,55vh)] overflow-auto rounded-md border border-border bg-muted/30 p-2 text-[10px] leading-relaxed whitespace-pre-wrap break-all">
                {diagBody || "—"}
              </pre>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Close</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={refundTarget !== null}
        onOpenChange={(o) => {
          if (!o) {
            setRefundTarget(null)
            setRefundDollarsInput("")
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Issue BlitzPay refund</AlertDialogTitle>
            <AlertDialogDescription>
              Refunds run on your Stripe Connect account. Application fees follow Stripe&apos;s refund rules. This action
              is staff-only and is idempotent per Stripe refund id.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-6 space-y-3 pb-2">
            <p className="text-xs text-muted-foreground">
              Maximum refundable now:{" "}
              <strong className="text-foreground tabular-nums">
                {refundTarget ? fmtCurrency(refundTarget.maxCents / 100) : "—"}
              </strong>
            </p>
            <label className="block space-y-1 text-xs">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Amount (USD)</span>
              <input
                type="text"
                inputMode="decimal"
                className="flex h-9 w-full rounded-md border border-input bg-background px-2 py-1 text-sm"
                value={refundDollarsInput}
                onChange={(e) => setRefundDollarsInput(e.target.value)}
              />
            </label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={refundBusy}>
              Cancel
            </AlertDialogCancel>
            <Button
              type="button"
              disabled={refundBusy || !refundTarget || !orgId}
              onClick={() => {
                void (async () => {
                  if (!refundTarget || !orgId) return
                  const raw = refundDollarsInput.trim().replace(/[$,]/g, "")
                  const dollars = Number.parseFloat(raw)
                  if (!Number.isFinite(dollars) || dollars <= 0) {
                    pushToast("Enter a valid refund amount.", "error")
                    return
                  }
                  const cents = Math.round(dollars * 100)
                  if (cents < 1 || cents > refundTarget.maxCents) {
                    pushToast(`Amount must be between $0.01 and ${(refundTarget.maxCents / 100).toFixed(2)}.`, "error")
                    return
                  }
                  setRefundBusy(true)
                  try {
                    const body: { orgInvoicePaymentId: string; amountCents?: number } = {
                      orgInvoicePaymentId: refundTarget.paymentId,
                    }
                    if (cents < refundTarget.maxCents) body.amountCents = cents
                    const res = await fetch(
                      `/api/organizations/${encodeURIComponent(orgId)}/invoices/${encodeURIComponent(invoice.id)}/blitzpay/refund`,
                      {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(body),
                      },
                    )
                    const j = (await res.json()) as { error?: string; message?: string; pending?: boolean }
                    if (!res.ok) {
                      pushToast(j.message ?? j.error ?? "Refund failed.", "error")
                      return
                    }
                    pushToast(
                      j.pending
                        ? "Refund submitted — balance updates when Stripe finishes processing."
                        : "Refund completed.",
                      "success",
                    )
                    setRefundTarget(null)
                    setRefundDollarsInput("")
                    void refreshInvoices()
                  } catch (e) {
                    pushToast(e instanceof Error ? e.message : "Network error.", "error")
                  } finally {
                    setRefundBusy(false)
                  }
                })()
              }}
            >
              {refundBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              Confirm refund
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Section title="Milestones">
        <div className="space-y-2">
          {[
            {
              date: fmtDate(invoice.issueDate),
              event: "Invoice issued",
              detail: fmtCurrency(grandTotal),
              type: "neutral" as const,
            },
            {
              date: fmtDate(invoice.dueDate),
              event: "Payment due",
              detail: "",
              type: invoice.status === "Overdue" ? ("danger" as const) : ("neutral" as const),
            },
            ...(invoice.paidDate && invoice.status === "Paid"
              ? [
                  {
                    date: fmtDate(invoice.paidDate),
                    event: "Marked paid",
                    detail: fmtCurrency(grandTotal),
                    type: "success" as const,
                  },
                ]
              : []),
          ].map((e, i) => (
            <div key={i} className={cn(DRAWER_NESTED_CARD, "flex items-center gap-3 p-2.5 rounded-md shadow-none")}>
              <div
                className={cn(
                  "w-2 h-2 rounded-full shrink-0",
                  e.type === "success"
                    ? "bg-[color:var(--status-success)]"
                    : e.type === "danger"
                      ? "bg-destructive"
                      : "bg-muted-foreground/40",
                )}
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-foreground">{e.event}</p>
                <p className="text-[10px] text-muted-foreground">{e.date}</p>
              </div>
              {e.detail ? <span className="text-xs font-semibold tabular-nums text-foreground">{e.detail}</span> : null}
            </div>
          ))}
        </div>
      </Section>
    </div>
  )
}

function FilesTab({ invoice }: { invoice: AdminInvoice }) {
  return (
    <div className="space-y-4">
      <DocumentAttachmentsPanel
        entityType="invoice"
        entityId={invoice.id}
        title="Invoice attachments"
        description="Attach certificate PDFs, signed paperwork, service reports, or internal invoice documents."
        defaultAttachmentType="external_certificate"
      />
      <InvoiceLinkedCertificatesPanel invoice={invoice} />
      {invoice.equipmentId ? (
        <CertificatePanel
          equipmentId={invoice.equipmentId}
          equipmentName={invoice.equipmentName ?? ""}
          customerId={invoice.customerId}
          customerName={invoice.customerName}
          invoiceId={invoice.id}
        />
      ) : (
        <div className="rounded-lg border-2 border-dashed border-border py-10 text-center bg-muted/10">
          <FileText className="w-8 h-8 text-muted-foreground/50 mx-auto mb-2" aria-hidden />
          <p className="text-sm text-muted-foreground font-medium">No equipment-linked certificates in this panel</p>
          <p className="text-xs text-muted-foreground/70 mt-1 max-w-sm mx-auto leading-snug">
            Use <span className="font-medium text-foreground/80">Invoice attachments</span> above for files, or attach certificates from the equipment record.
          </p>
        </div>
      )}
    </div>
  )
}

function InvoiceLinkedCertificatesPanel({ invoice }: { invoice: AdminInvoice }) {
  const activeOrg = useActiveOrganization()
  const orgId = activeOrg.status === "ready" ? activeOrg.organizationId : null
  const workOrderIds = useMemo(
    () => [...new Set([...(invoice.linkedWorkOrderIds ?? []), invoice.workOrderId].filter(Boolean))],
    [invoice.linkedWorkOrderIds, invoice.workOrderId],
  )
  const [items, setItems] = useState<Array<CertificateAttachment & { sourceWorkOrderId: string }>>([])
  const [loading, setLoading] = useState(false)
  const [openingId, setOpeningId] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!orgId || workOrderIds.length === 0) {
      setItems([])
      return () => {
        cancelled = true
      }
    }
    setLoading(true)
    void (async () => {
      const supabase = createBrowserSupabaseClient()
      const loaded: Array<CertificateAttachment & { sourceWorkOrderId: string }> = []
      for (const workOrderId of workOrderIds) {
        const rows = await listCertificateAttachmentsForWorkOrder(supabase, { organizationId: orgId, workOrderId }).catch(
          () => [] as CertificateAttachment[],
        )
        loaded.push(...rows.map((row) => ({ ...row, sourceWorkOrderId: workOrderId })))
      }
      if (cancelled) return
      const seen = new Set<string>()
      setItems(loaded.filter((item) => {
        if (seen.has(item.id)) return false
        seen.add(item.id)
        return true
      }))
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, workOrderIds])

  async function openAttachment(item: CertificateAttachment) {
    setOpeningId(item.id)
    try {
      const supabase = createBrowserSupabaseClient()
      const url = await signedUrlForCertificateAttachment(supabase, item.storagePath)
      if (url) window.open(url, "_blank", "noopener,noreferrer")
    } finally {
      setOpeningId(null)
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Linked work order certificates</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Uploaded external certificates connected through this invoice’s linked work orders or calibration records.
          </p>
        </div>
        <FileSignature className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="mt-3 divide-y divide-border overflow-hidden rounded-lg border border-border">
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-3 py-5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading certificates...
          </div>
        ) : items.length === 0 ? (
          <div className="px-3 py-5 text-center">
            <p className="text-xs font-medium text-muted-foreground">No linked certificate uploads yet</p>
            <p className="mt-1 text-[11px] text-muted-foreground/70">
              Upload certificates on the work order certificate tab or attach a certificate PDF directly above.
            </p>
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 bg-background px-3 py-2.5">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-foreground">{item.title?.trim() || item.fileName}</p>
                <p className="text-[11px] text-muted-foreground">
                  {item.category === "external_calibration" ? "External certificate" : "Certificate file"} ·{" "}
                  {formatAttachmentSize(item.fileSizeBytes)} · WO {item.sourceWorkOrderId.slice(0, 8)}
                  {item.portalReleaseStatus ? ` · ${item.portalReleaseStatus.replace(/_/g, " ")}` : ""}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                disabled={openingId === item.id}
                onClick={() => void openAttachment(item)}
                aria-label={`Open ${item.fileName}`}
              >
                {openingId === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

function CommentsTab() {
  const [comment, setComment] = useState("")
  const [comments, setComments] = useState([
    { id: 1, author: "Admin", text: "Invoice sent to customer via email.", time: "Apr 29, 2026 at 9:14 AM", internal: false },
    { id: 2, author: "Marcus Webb", text: "Customer confirmed receipt, said payment in 2 weeks.", time: "Apr 30, 2026 at 2:05 PM", internal: true },
  ])

  function addComment() {
    if (!comment.trim()) return
    setComments((prev) => [...prev, {
      id: Date.now(),
      author: "Admin",
      text: comment.trim(),
      time: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + " at " + new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
      internal: false,
    }])
    setComment("")
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        {comments.map((c) => (
          <div key={c.id} className="flex items-start gap-2.5">
            <div className="w-6 h-6 rounded-full bg-primary/20 flex items-center justify-center shrink-0 mt-0.5">
              <span className="text-[9px] font-bold text-primary">{c.author[0]}</span>
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-0.5">
                <span className="text-xs font-semibold text-foreground">{c.author}</span>
                {c.internal && (
                  <span className="inline-flex items-center rounded-full bg-muted border border-border px-1.5 py-0 text-[9px] font-medium text-muted-foreground">Internal</span>
                )}
                <span className="text-[10px] text-muted-foreground">{c.time}</span>
              </div>
              <p className={cn(DRAWER_NESTED_CARD, "text-xs text-foreground leading-relaxed px-3 py-2")}>{c.text}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addComment()}
          placeholder="Add a comment..."
          className={cn(DRAWER_FIELD_CLASS, "flex-1 px-3 py-2")}
        />
        <Button size="sm" variant="outline" onClick={addComment} className="text-xs cursor-pointer px-3">Post</Button>
      </div>
    </div>
  )
}

function linkedWorkOrderIdsForInvoice(invoice: AdminInvoice): string[] {
  const ids = [...(invoice.linkedWorkOrderIds ?? []), invoice.workOrderId].filter((x): x is string => Boolean(x?.trim()))
  return [...new Set(ids)]
}

function WorkOrdersTab({ invoice }: { invoice: AdminInvoice }) {
  const woIds = linkedWorkOrderIdsForInvoice(invoice)
  if (woIds.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed border-border py-10 text-center">
        <ClipboardList className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
        <p className="text-sm text-muted-foreground font-medium">No linked work orders</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {woIds.map((woId) => (
        <Link
          key={woId}
          href={`/work-orders?open=${encodeURIComponent(woId)}`}
          className={cn(
            DRAWER_NESTED_CARD,
            "flex items-center justify-between p-3 rounded-xl hover:border-primary/30 ds-hover-list-row-xs cursor-pointer group shadow-[0_1px_3px_rgba(0,0,0,0.06)]",
          )}
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
              <ClipboardList className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-xs font-semibold font-mono text-primary">{getWorkOrderDisplay({ id: woId })}</p>
              <p className="text-[10px] text-muted-foreground">{invoice.equipmentName}</p>
            </div>
          </div>
          <ExternalLink className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-primary transition-colors" />
        </Link>
      ))}
    </div>
  )
}

function ActivityTab({ invoice }: { invoice: AdminInvoice }) {
  const invoiceLabel = invoice.invoiceNumber?.trim() || "Invoice"
  const events = [
    { date: fmtDate(invoice.issueDate), time: "9:00 AM", actor: "Admin", action: "Created invoice", detail: invoiceLabel },
    { date: fmtDate(invoice.issueDate), time: "9:14 AM", actor: "Admin", action: "Changed status to Sent", detail: "" },
    ...(invoice.status === "Paid" && invoice.paidDate ? [
      { date: fmtDate(invoice.paidDate), time: "11:32 AM", actor: "Admin", action: "Payment recorded", detail: fmtCurrency(invoice.amount) },
      { date: fmtDate(invoice.paidDate), time: "11:32 AM", actor: "System", action: "Status updated to Paid", detail: "" },
    ] : [
      { date: "Today", time: "—", actor: "System", action: "Invoice outstanding", detail: `${daysOverdue(invoice.dueDate) > 0 ? `${daysOverdue(invoice.dueDate)} days overdue` : "Pending payment"}` },
    ]),
  ]

  return (
    <div className="space-y-1">
      {events.map((e, i) => (
        <div key={i} className="flex items-start gap-3 py-2.5 border-b border-border/50 last:border-0">
          <div className="w-1.5 h-1.5 rounded-full bg-primary/50 mt-1.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-foreground">{e.action}</span>
              {e.detail && <span className="text-[10px] text-muted-foreground">— {e.detail}</span>}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">{e.actor} · {e.date} {e.time}</p>
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Small helpers ────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">{title}</p>
      <div className={cn(DRAWER_NESTED_CARD, "ds-shadow-card overflow-hidden divide-y divide-border")}>
        {children}
      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-3 py-2.5">
      <span className="text-xs text-muted-foreground shrink-0 w-28">{label}</span>
      <span className="text-xs text-foreground text-right flex-1">{value}</span>
    </div>
  )
}

function EditRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-4 px-3 py-2.5">
      <span className="text-xs text-muted-foreground shrink-0 pt-1.5 w-28">{label}</span>
      <div className="flex-1">{children}</div>
    </div>
  )
}

function EditableLineItems({
  items,
  onChange,
  extraActions,
}: {
  items: LineItem[]
  onChange: (items: LineItem[]) => void
  extraActions?: ReactNode
}) {
  function updateItem(idx: number, field: keyof LineItem, raw: string) {
    onChange(items.map((item, i) =>
      i !== idx ? item : { ...item, [field]: field === "description" ? raw : parseFloat(raw) || 0 }
    ))
  }
  function addItem() { onChange([...items, { description: "", qty: 1, unit: 0 }]) }
  function removeItem(idx: number) { onChange(items.filter((_, i) => i !== idx)) }
  const total = items.reduce((s, i) => s + i.qty * i.unit, 0)

  return (
    <div className="space-y-2 p-3">
      <table className="w-full text-xs">
        <thead className="ds-thead-bg">
          <tr>
            <th className="text-left px-2 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Description</th>
            <th className="text-right px-2 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-14">Qty</th>
            <th className="text-right px-2 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-20">Unit</th>
            <th className="text-right px-2 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-16">Total</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {items.map((item, i) => (
            <tr key={i}>
              <td className="px-1 py-1.5">
                <input type="text" value={item.description} onChange={(e) => updateItem(i, "description", e.target.value)} placeholder="Item description"
                  className={cn(DRAWER_FIELD_CLASS, "w-full focus:ring-1")} />
              </td>
              <td className="px-1 py-1.5">
                <input type="number" value={item.qty} onChange={(e) => updateItem(i, "qty", e.target.value)}
                  className={cn(DRAWER_FIELD_CLASS, "w-full text-right focus:ring-1")} />
              </td>
              <td className="px-1 py-1.5">
                <input type="number" value={item.unit} onChange={(e) => updateItem(i, "unit", e.target.value)}
                  className={cn(DRAWER_FIELD_CLASS, "w-full text-right focus:ring-1")} />
              </td>
              <td className="px-2 py-1.5 text-right font-medium text-foreground">{fmtCurrency(item.qty * item.unit)}</td>
              <td className="px-1 py-1.5 text-center">
                <button onClick={() => removeItem(i)} className="text-muted-foreground hover:text-destructive transition-colors cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="ds-tfoot-bg border-t border-border">
          <tr>
            <td colSpan={3} className="px-2 py-2 text-right font-semibold text-foreground text-xs uppercase tracking-wide">Total</td>
            <td className="px-2 py-2 text-right font-bold text-foreground tabular-nums">{fmtCurrency(total)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      <div className="flex flex-wrap items-center gap-2">
        {extraActions}
        <button onClick={addItem} className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 transition-colors cursor-pointer font-medium">
          <Plus className="w-3.5 h-3.5" /> Add Line Item
        </button>
      </div>
    </div>
  )
}

function ReadOnlyLineItems({
  items,
  total,
  maskMoney,
  detailFallback,
}: {
  items: LineItem[]
  total: number
  maskMoney?: boolean
  /** When there are no displayable line items, show notes / instructions / internal notes instead. */
  detailFallback?: string | null
}) {
  const displayItems = useMemo(() => filterLineItemsForDisplay(items), [items])

  return (
    <table className="w-full text-xs">
      <thead className="ds-thead-bg">
        <tr>
          <th className="text-left px-3 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Description</th>
          <th className="text-right px-3 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-10">Qty</th>
          <th className="text-right px-3 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-16">Unit</th>
          <th className="text-center px-3 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-16">Tax</th>
          <th className="text-right px-3 py-2 text-[10px] font-semibold text-muted-foreground uppercase tracking-wide w-16">Total</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {displayItems.length > 0 ? (
          displayItems.map((item, i) => (
            <tr key={i}>
              <td className="px-3 py-2 text-foreground">
                <span className="block">{item.description?.trim() ? item.description : "—"}</span>
                {item.item_type?.trim() && !looksLikeUuid(item.item_type.trim()) ? (
                  <span className="block text-[10px] text-muted-foreground mt-0.5">{item.item_type.trim()}</span>
                ) : null}
              </td>
              <td className="px-3 py-2 text-right text-muted-foreground">{item.qty}</td>
              <td className="px-3 py-2 text-right text-muted-foreground">
                {maskMoney ? "—" : fmtCurrency(item.unit)}
              </td>
              <td className="px-3 py-2 text-center text-muted-foreground">
                {item.taxable === false ? "No" : "Yes"}
              </td>
              <td className="px-3 py-2 text-right font-medium text-foreground tabular-nums">
                {maskMoney ? "—" : fmtCurrency(item.qty * item.unit)}
              </td>
            </tr>
          ))
        ) : detailFallback?.trim() ? (
          <tr>
            <td colSpan={5} className="px-3 py-3 text-muted-foreground leading-relaxed whitespace-pre-wrap">
              {detailFallback.trim()}
            </td>
          </tr>
        ) : (
          <tr>
            <td colSpan={5} className="px-3 py-3 text-muted-foreground italic text-center">
              No line-item rows on file — stored invoice total is shown below.
            </td>
          </tr>
        )}
      </tbody>
      <tfoot className="ds-tfoot-bg border-t border-border">
        <tr>
          <td colSpan={4} className="px-3 py-2 text-right font-semibold text-foreground text-xs uppercase tracking-wide">Total</td>
          <td className="px-3 py-2 text-right font-bold text-foreground tabular-nums">
            {maskMoney ? "—" : fmtCurrency(total)}
          </td>
        </tr>
      </tfoot>
    </table>
  )
}

// ─── Main exported component ──────────────────────────────────────────────────

interface InvoiceDetailViewProps {
  invoice: AdminInvoice
  onClose: () => void
  /** After duplicate (or similar), switch the drawer to another invoice id. */
  onSelectInvoiceId?: (invoiceId: string) => void
}

let toastCounter = 0

export function InvoiceDetailView({ invoice, onClose, onSelectInvoiceId }: InvoiceDetailViewProps) {
  const { canArchiveRestore } = useOrgArchivePermissions()
  const { permissions } = useOrgPermissions()
  const showFinancials = permissions.canViewBilling
  // Phase 2 (Permissions): gate invoice mutations through the central capability
  // map. UI hides write actions and the back-end re-enforces via requireOrgPermission.
  const canEditInvoices = permissions.canEditInvoices
  const canEditInvoiceFinancials =
    showFinancials && (permissions.canApproveInvoices || permissions.canEditOrgBilling)
  const { updateInvoice, archiveInvoice, restoreInvoice, refreshInvoices } = useInvoices()
  const { organizationId, status: orgStatus } = useActiveOrganization()
  const { workspace } = useTenant()
  const documentBranding = useMemo(() => documentBrandingFromTenantWorkspace(workspace), [workspace])

  const invoiceLinkedWoLabels = useMemo(() => {
    const ids = linkedWorkOrderIdsForInvoice(invoice)
    return ids.map((id) => ({ id, label: getWorkOrderDisplay({ id }) }))
  }, [invoice])

  const invoiceLifecycleEvents = useMemo(
    () => buildInvoiceServiceTimeline(invoice, invoiceLinkedWoLabels),
    [invoice, invoiceLinkedWoLabels],
  )

  const invoicePrintHref = useMemo(() => {
    const oid = organizationId?.trim()
    if (!oid || !invoice.id) return null
    return `/organizations/${encodeURIComponent(oid)}/invoices/${encodeURIComponent(invoice.id)}/print`
  }, [organizationId, invoice.id])

  const canStaffInvoiceDocuments =
    Boolean(invoicePrintHref) && (permissions.canViewFinancials || permissions.canEditInvoices)

  const canCopyCustomerInvoiceUrl =
    canEditInvoices &&
    !invoice.isArchived &&
    invoice.status !== "Draft" &&
    invoice.status !== "Void"

  const canSavePdfToRecord = Boolean(canEditInvoices && orgStatus === "ready" && organizationId?.trim())

  const canMarkPaidFromMenu =
    canEditInvoices &&
    showFinancials &&
    !["Draft", "Paid", "Void"].includes(invoice.status) &&
    !invoice.isArchived

  const canVoidFromMenu =
    canEditInvoices && showFinancials && invoice.status !== "Void" && !invoice.isArchived

  // Tabs + layout state
  const [activeTab,    setActiveTab]    = useState<Tab>("info")
  const [showPreview,  setShowPreview]  = useState(false)
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>("laptop")
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings]         = useState<DisplaySettings>(DEFAULT_SETTINGS)

  // Edit state
  const [editing,    setEditing]    = useState(false)
  const [draft,      setDraft]      = useState<Partial<AdminInvoice>>({})
  const [draftItems, setDraftItems] = useState<LineItem[]>([])
  const lineItemsEditBaselineKeyRef = useRef<string | null>(null)

  // Toasts
  const [toasts, setToasts] = useState<{ id: number; message: string; kind: "success" | "error" }[]>([])

  // Modals
  const [modal, setModal] = useState<"email" | "sms" | "payment" | null>(null)
  const [emailVariant, setEmailVariant] = useState<"send" | "resend">("send")
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false)
  const [destructiveDialog, setDestructiveDialog] = useState<null | "void" | "markPaid">(null)
  const [duplicateInvoiceBusy, setDuplicateInvoiceBusy] = useState(false)
  const [savePdfBusy, setSavePdfBusy] = useState(false)
  const [downloadPdfBusy, setDownloadPdfBusy] = useState(false)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [restoreBusy, setRestoreBusy] = useState(false)
  const [catalogPickerOpen, setCatalogPickerOpen] = useState(false)

  const appendCatalogInvoiceLine = useCallback((row: CatalogListItemRow, qty: number) => {
    const snap = buildQuoteInvoiceLineSnapshot(row, qty)
    setDraftItems((prev) => [...prev, snap])
  }, [])

  function toast(message: string, kind: "success" | "error" = "success") {
    const id = ++toastCounter
    setToasts((prev) => [...prev, { id, message, kind }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3500)
  }

  const alreadyEmailed = invoice.status === "Sent" && Boolean(invoice.sentAt)

  function openEmailModal(variant: "send" | "resend") {
    setEmailVariant(variant)
    setModal("email")
  }

  async function copyInvoiceUrlToClipboard() {
    if (typeof window === "undefined") {
      toast("Copy link is only available in the browser.", "error")
      return
    }
    const oid = organizationId?.trim()
    if (!oid) {
      toast("Select an organization to copy a customer invoice link.", "error")
      return
    }
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(oid)}/invoices/${encodeURIComponent(invoice.id)}/customer-portal-link`,
        { method: "POST" },
      )
      const data = (await res.json().catch(() => ({}))) as { accessUrl?: string; error?: string; message?: string }
      if (!res.ok || !data.accessUrl) {
        toast(
          typeof data.error === "string"
            ? data.error
            : typeof data.message === "string"
              ? data.message
              : "Could not create a secure customer invoice link.",
          "error",
        )
        return
      }
      await navigator.clipboard.writeText(data.accessUrl)
      toast("Customer invoice link copied")
    } catch {
      toast("Could not copy link", "error")
    }
  }

  async function downloadInvoicePdf() {
    const oid = organizationId?.trim()
    if (!oid || downloadPdfBusy) return
    setDownloadPdfBusy(true)
    try {
      const url = `/api/organizations/${encodeURIComponent(oid)}/invoices/${encodeURIComponent(invoice.id)}/pdf`
      const res = await fetch(url, { credentials: "include", cache: "no-store" })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { message?: string }
        toast(typeof j.message === "string" ? j.message : "Could not download PDF.", "error")
        return
      }
      const blob = await res.blob()
      const cd = res.headers.get("Content-Disposition")
      let name = buildInvoicePdfFilename(invoice.invoiceNumber?.trim() || "Invoice")
      const m = cd?.match(/filename="([^"]+)"/i)
      if (m?.[1]) name = m[1].trim()
      const href = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = href
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(href)
      toast("Invoice PDF downloaded")
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not download PDF.", "error")
    } finally {
      setDownloadPdfBusy(false)
    }
  }

  async function saveInvoicePdfToRecord() {
    const oid = organizationId?.trim()
    if (!oid || !canSavePdfToRecord || savePdfBusy) return
    setSavePdfBusy(true)
    try {
      const url = `/api/organizations/${encodeURIComponent(oid)}/invoices/${encodeURIComponent(invoice.id)}/pdf`
      const res = await fetch(url, { credentials: "include", cache: "no-store" })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { message?: string }
        toast(typeof j.message === "string" ? j.message : "Could not generate PDF.", "error")
        return
      }
      const blob = await res.blob()
      const filename = buildInvoicePdfFilename(invoice.invoiceNumber?.trim() || "Invoice")
      const file = new File([blob], filename, { type: "application/pdf" })
      const form = new FormData()
      form.set("file", file)
      form.set("entityType", "invoice")
      form.set("entityId", invoice.id)
      form.set("attachmentType", "signed_paperwork")
      form.set("visibilityScope", "internal")
      form.set("sourceSystem", "invoice_pdf")
      const up = await fetch(`/api/organizations/${encodeURIComponent(oid)}/attachments`, {
        method: "POST",
        body: form,
        credentials: "include",
      })
      const j = (await up.json().catch(() => ({}))) as { message?: string }
      if (!up.ok) {
        toast(typeof j.message === "string" ? j.message : "Could not save PDF to invoice.", "error")
        return
      }
      toast("PDF saved to invoice attachments")
      setActiveTab("files")
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not save PDF.", "error")
    } finally {
      setSavePdfBusy(false)
    }
  }

  async function duplicateInvoice() {
    const oid = organizationId?.trim()
    if (!oid || duplicateInvoiceBusy) return
    setDuplicateInvoiceBusy(true)
    try {
      const res = await fetch(
        `/api/organizations/${encodeURIComponent(oid)}/invoices/${encodeURIComponent(invoice.id)}/duplicate`,
        { method: "POST", credentials: "include" },
      )
      const data = (await res.json().catch(() => ({}))) as {
        invoiceId?: string
        message?: string
        invoiceNumber?: string
      }
      if (!res.ok) {
        toast(typeof data.message === "string" ? data.message : "Could not duplicate invoice.", "error")
        return
      }
      if (data.invoiceId) {
        await refreshInvoices()
        toast(data.invoiceNumber ? `Draft invoice created (${data.invoiceNumber})` : "Draft invoice created")
        onSelectInvoiceId?.(data.invoiceId)
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not duplicate invoice.", "error")
    } finally {
      setDuplicateInvoiceBusy(false)
    }
  }

  async function executeMarkPaidFromDialog() {
    const { error } = await updateInvoice(invoice.id, {
      status: "Paid",
      paidAt: new Date().toISOString(),
    })
    if (error) {
      toast(`Could not mark paid: ${error}`, "error")
      return
    }
    toast("Invoice marked as paid")
    setDestructiveDialog(null)
  }

  async function executeVoidFromDialog() {
    const { error } = await updateInvoice(invoice.id, { status: "Void" })
    if (error) {
      toast(`Could not void: ${error}`, "error")
      return
    }
    toast("Invoice voided")
    setDestructiveDialog(null)
  }

  function startEdit() {
    if (invoice.isArchived || !canEditInvoiceFinancials) return
    setDraft({ status: invoice.status, dueDate: invoice.dueDate, notes: invoice.notes })
    const initialLines = invoice.lineItems.map((li) => ({ ...li }))
    setDraftItems(initialLines)
    lineItemsEditBaselineKeyRef.current = stableCanonicalLineItemsKey(initialLines)
    setEditing(true)
    setActiveTab("info")
  }

  function cancelEdit() {
    setEditing(false)
    setDraft({})
    setDraftItems([])
    lineItemsEditBaselineKeyRef.current = null
    setCatalogPickerOpen(false)
  }

  async function saveEdit() {
    const nextStatus = (draft.status ?? invoice.status) as InvoiceStatus
    const nextLines: QuoteInvoiceLineItem[] = draftItems.map((li) => {
      const row: QuoteInvoiceLineItem = {
        description: li.description,
        qty: li.qty,
        unit: li.unit,
      }
      if (li.catalog_item_id) row.catalog_item_id = li.catalog_item_id
      if (li.sku) row.sku = li.sku
      if (li.item_type) row.item_type = li.item_type
      if (li.unit_label) row.unit_label = li.unit_label
      if (li.source_ref) row.source_ref = li.source_ref
      if (li.taxable !== undefined) row.taxable = li.taxable
      if (li.tax_category) row.tax_category = li.tax_category
      if (li.tax_rate_percent !== undefined) row.tax_rate_percent = li.tax_rate_percent
      if (li.tax_amount !== undefined) row.tax_amount = li.tax_amount
      return row
    })

    const baseline = lineItemsEditBaselineKeyRef.current
    const nextKey = stableCanonicalLineItemsKey(nextLines)
    const lineItemsChanged = baseline === null || nextKey !== baseline

    const patch: Parameters<typeof updateOrgInvoice>[3] = {
      status: nextStatus,
      dueDate: draft.dueDate ?? invoice.dueDate,
      notes: draft.notes ?? invoice.notes,
    }
    if (lineItemsChanged) {
      patch.lineItems = nextLines
      patch.amountCents = Math.round(nextLines.reduce((s, i) => s + i.qty * i.unit, 0) * 100)
    }
    if (nextStatus === "Paid" && !invoice.paidDate) {
      patch.paidAt = new Date().toISOString()
    }
    const { error } = await updateInvoice(invoice.id, patch)
    if (error) {
      toast(`Could not save: ${error}`, "error")
      return
    }
    setEditing(false)
    setDraft({})
    setDraftItems([])
    lineItemsEditBaselineKeyRef.current = null
    toast("Invoice updated successfully")
  }

  async function confirmArchiveInvoice() {
    setArchiveBusy(true)
    const { error } = await archiveInvoice(invoice.id)
    setArchiveBusy(false)
    setArchiveDialogOpen(false)
    if (error) {
      toast(`Could not archive: ${error}`, "error")
      return
    }
    toast("Invoice archived")
    onClose()
  }

  async function confirmRestoreInvoice() {
    setRestoreBusy(true)
    const { error } = await restoreInvoice(invoice.id)
    setRestoreBusy(false)
    if (error) {
      toast(`Could not restore: ${error}`, "error")
      return
    }
    toast("Invoice restored")
  }

  function setField<K extends keyof AdminInvoice>(field: K, value: AdminInvoice[K]) {
    setDraft((prev) => ({ ...prev, [field]: value }))
  }

  function handleApplyReminder(text: string) {
    if (!canEditInvoiceFinancials) return
    setDraft((prev) => ({ ...prev, notes: text }))
    if (!editing) startEdit()
    toast("Reminder draft applied to notes — review and save")
  }

  const currentStatus = (draft.status ?? invoice.status) as InvoiceStatus
  const balanceAllowsPayment =
    invoice.balanceDueCents == null ? !["Paid", "Void", "Draft"].includes(currentStatus) : invoice.balanceDueCents > 0
  const canRecordPayment =
    showFinancials && canEditInvoices && !["Void", "Draft"].includes(currentStatus) && balanceAllowsPayment

  const TABS: { id: Tab; label: string; icon: ReactNode }[] = useMemo(() => {
    const base: { id: Tab; label: string; icon: ReactNode }[] = [
      { id: "info", label: "Info", icon: <FileText className="w-3.5 h-3.5 shrink-0" /> },
      { id: "payments", label: "Payments", icon: <CreditCard className="w-3.5 h-3.5 shrink-0" /> },
      { id: "files", label: "Files", icon: <Paperclip className="w-3.5 h-3.5 shrink-0" /> },
      { id: "comments", label: "Comments", icon: <MessageSquare className="w-3.5 h-3.5 shrink-0" /> },
      { id: "work-orders", label: "Work Orders", icon: <ClipboardList className="w-3.5 h-3.5 shrink-0" /> },
      { id: "activity", label: "Activity", icon: <History className="w-3.5 h-3.5 shrink-0" /> },
    ]
    if (!showFinancials) return base.filter((t) => t.id !== "payments")
    return base
  }, [showFinancials])

  useEffect(() => {
    if (!showFinancials && activeTab === "payments") setActiveTab("info")
  }, [showFinancials, activeTab])

  const [membershipInvoiceLabel, setMembershipInvoiceLabel] = useState<string | null>(null)
  useEffect(() => {
    if (!organizationId || orgStatus !== "ready" || !(permissions.canViewFinancialReports || permissions.canViewFinancials)) {
      setMembershipInvoiceLabel(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(
          `/api/organizations/${encodeURIComponent(organizationId)}/blitzpay/membership-insights?orgInvoiceId=${encodeURIComponent(invoice.id)}`,
          { credentials: "include", cache: "no-store" },
        )
        const j = (await res.json()) as { invoiceMembershipTag?: { membershipNumber: string } | null }
        if (!res.ok || cancelled) return
        const tag = j.invoiceMembershipTag
        if (tag?.membershipNumber) setMembershipInvoiceLabel(tag.membershipNumber)
        else setMembershipInvoiceLabel(null)
      } catch {
        if (!cancelled) setMembershipInvoiceLabel(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [organizationId, orgStatus, invoice.id, permissions.canViewFinancialReports, permissions.canViewFinancials])

  const DEVICES: { id: PreviewDevice; icon: React.ReactNode; label: string }[] = [
    { id: "mobile",  icon: <Smartphone className="w-3.5 h-3.5" />,  label: "Mobile" },
    { id: "tablet",  icon: <Tablet className="w-3.5 h-3.5" />,      label: "Tablet" },
    { id: "laptop",  icon: <Monitor className="w-3.5 h-3.5" />,     label: "Laptop" },
    { id: "pdf",     icon: <FileText className="w-3.5 h-3.5" />,    label: "PDF" },
  ]

  return (
    <>
      {membershipInvoiceLabel ? (
        <div className="mx-5 mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-foreground">
          <Badge variant="outline" className="text-[10px] font-semibold border-emerald-500/40 text-emerald-900 dark:text-emerald-100">
            Membership billing
          </Badge>
          <span className="text-muted-foreground">
            Generated from recurring membership <span className="font-medium text-foreground">{membershipInvoiceLabel}</span>
          </span>
        </div>
      ) : null}
      {/* ── Top action bar ─────────────────────────────────────────────────── */}
      <div className="flex items-center gap-2 px-5 py-3 border-b border-border dark:border-[#25324C] flex-wrap shrink-0">
        {editing ? (
          <>
            <Button size="sm" variant="default" className="gap-1.5 text-xs cursor-pointer" onClick={() => void saveEdit()}>
              <Check className="w-3.5 h-3.5" /> Save Changes
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer" onClick={cancelEdit}>
              <X className="w-3.5 h-3.5" /> Cancel
            </Button>
          </>
        ) : invoice.isArchived ? (
          canArchiveRestore ? (
            <Button
              size="sm"
              variant="default"
              className="gap-1.5 text-xs cursor-pointer"
              disabled={restoreBusy}
              onClick={() => void confirmRestoreInvoice()}
            >
              {restoreBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              Restore
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground px-1">Archived (restore requires owner, admin, or manager)</span>
          )
        ) : (
          <>
            {showFinancials ? (
              <>
                {!canEditInvoices ? (
                  <RestrictedNotice
                    inline
                    capability="canEditInvoices"
                    title="Invoice actions restricted to other roles."
                  />
                ) : alreadyEmailed ? (
                  <>
                    <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-not-allowed" disabled>
                      <Mail className="w-3.5 h-3.5" /> Already Sent
                    </Button>
                    <Button
                      size="sm"
                      variant="default"
                      className="gap-1.5 text-xs cursor-pointer"
                      onClick={() => openEmailModal("resend")}
                    >
                      <Mail className="w-3.5 h-3.5" /> Resend Invoice
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="default" className="gap-1.5 text-xs cursor-pointer" onClick={() => openEmailModal("send")}>
                    <Mail className="w-3.5 h-3.5" /> Email to Customer
                  </Button>
                )}

                {canStaffInvoiceDocuments ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 text-xs cursor-pointer px-2"
                        type="button"
                        aria-label="Invoice document and payment actions"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="min-w-[13.5rem] text-xs">
                      {canEditInvoices ? (
                        <DropdownMenuItem
                          className="text-xs gap-2 cursor-pointer"
                          onSelect={() => openEmailModal(alreadyEmailed ? "resend" : "send")}
                        >
                          <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                          {alreadyEmailed ? "Resend invoice" : "Email invoice"}
                        </DropdownMenuItem>
                      ) : null}
                      {canCopyCustomerInvoiceUrl ? (
                        <DropdownMenuItem
                          className="text-xs gap-2 cursor-pointer"
                          onSelect={(e) => {
                            e.preventDefault()
                            void copyInvoiceUrlToClipboard()
                          }}
                        >
                          <Link2 className="w-3.5 h-3.5 text-muted-foreground" />
                          Copy Customer Invoice Link
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        className="text-xs gap-2 cursor-pointer"
                        disabled={downloadPdfBusy}
                        onSelect={(e) => {
                          e.preventDefault()
                          void downloadInvoicePdf()
                        }}
                      >
                        <Download className="w-3.5 h-3.5 text-muted-foreground" />
                        {downloadPdfBusy ? "Preparing PDF…" : "Download PDF"}
                      </DropdownMenuItem>
                      {invoicePrintHref ? (
                        <DropdownMenuItem
                          className="text-xs gap-2 cursor-pointer"
                          onSelect={(e) => {
                            e.preventDefault()
                            window.open(invoicePrintHref, "_blank", "noopener,noreferrer")
                          }}
                        >
                          <Printer className="w-3.5 h-3.5 text-muted-foreground" />
                          Print invoice
                        </DropdownMenuItem>
                      ) : null}
                      {canSavePdfToRecord ? (
                        <DropdownMenuItem
                          className="text-xs gap-2 cursor-pointer"
                          disabled={savePdfBusy}
                          onSelect={(e) => {
                            e.preventDefault()
                            void saveInvoicePdfToRecord()
                          }}
                        >
                          <Save className="w-3.5 h-3.5 text-muted-foreground" />
                          {savePdfBusy ? "Saving…" : "Save PDF to record"}
                        </DropdownMenuItem>
                      ) : null}
                      {canEditInvoices ? (
                        <>
                          {canRecordPayment ? (
                            <DropdownMenuItem
                              className="text-xs gap-2 cursor-pointer"
                              onSelect={() => setModal("payment")}
                            >
                              <CreditCard className="w-3.5 h-3.5 text-muted-foreground" />
                              Record payment
                            </DropdownMenuItem>
                          ) : null}
                          {canMarkPaidFromMenu ? (
                            <DropdownMenuItem
                              className="text-xs gap-2 cursor-pointer"
                              onSelect={() => setDestructiveDialog("markPaid")}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-muted-foreground" />
                              Mark paid
                            </DropdownMenuItem>
                          ) : null}
                          {canVoidFromMenu ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                className="text-xs gap-2 cursor-pointer"
                                onSelect={() => setDestructiveDialog("void")}
                              >
                                <Ban className="w-3.5 h-3.5" />
                                Void invoice
                              </DropdownMenuItem>
                            </>
                          ) : null}
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}

                {canEditInvoices && canRecordPayment ? (
                  <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer" onClick={() => setModal("payment")}>
                    <CreditCard className="w-3.5 h-3.5" /> Record Payment
                  </Button>
                ) : null}
              </>
            ) : null}

            {/* Edit */}
            {canEditInvoiceFinancials ? (
              <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer" onClick={startEdit}>
                <Pencil className="w-3.5 h-3.5" /> Edit
              </Button>
            ) : null}

            <span className="flex-1 min-w-[0.5rem]" aria-hidden />

            <div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5 text-xs cursor-pointer" type="button">
                    More <ChevronDown className="w-3 h-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[13.5rem] text-xs">
                  {canEditInvoices && !invoice.isArchived ? (
                    <DropdownMenuItem
                      className="text-xs gap-2 cursor-pointer"
                      disabled={duplicateInvoiceBusy}
                      onSelect={(e) => {
                        e.preventDefault()
                        void duplicateInvoice()
                      }}
                    >
                      <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                      {duplicateInvoiceBusy ? "Duplicating…" : "Duplicate invoice"}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    className="text-xs gap-2 cursor-pointer"
                    onSelect={() => {
                      setActiveTab("files")
                    }}
                  >
                    <Paperclip className="w-3.5 h-3.5 text-muted-foreground" />
                    Attach certificates
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-xs gap-2 cursor-pointer"
                    onSelect={() => {
                      setActiveTab("files")
                      toast("Upload a contract PDF under Invoice attachments.")
                    }}
                  >
                    <FileSignature className="w-3.5 h-3.5 text-muted-foreground" />
                    Attach contract
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-xs gap-2 cursor-pointer" onSelect={() => setActiveTab("comments")}>
                    <StickyNote className="w-3.5 h-3.5 text-muted-foreground" />
                    Add internal note
                  </DropdownMenuItem>
                  <DropdownMenuItem className="text-xs gap-2 cursor-pointer" onSelect={() => setActiveTab("activity")}>
                    <ClipboardList className="w-3.5 h-3.5 text-muted-foreground" />
                    View audit log
                  </DropdownMenuItem>
                  {canArchiveRestore ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-xs gap-2 cursor-pointer" onSelect={() => setArchiveDialogOpen(true)}>
                        <Archive className="w-3.5 h-3.5 text-muted-foreground" />
                        Archive invoice
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </>
        )}
      </div>

      {/* ── Preview + Settings toggle bar ──────────────────────────────────── */}
      {!editing && !invoice.isArchived && showFinancials && (
        <div className="flex items-center gap-2 px-5 py-2 border-b border-border dark:border-[#25324C] shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className={cn(
              "flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border border-transparent transition-all duration-150 cursor-pointer",
              showPreview
                ? "bg-primary text-primary-foreground border-primary shadow-sm dark:bg-[#13233F] dark:text-[#6EA8FF] dark:border-[#296cff]/30 dark:shadow-[0_0_18px_-6px_rgba(41,108,255,0.45)]"
                : "bg-transparent text-foreground border-border hover:border-primary/50 dark:hover:bg-[#13233F]/25",
            )}
          >
            {showPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPreview ? "Hide Preview" : "Preview Invoice"}
          </button>

          {showPreview && (
            <div className="flex items-center gap-1 ml-2">
              {DEVICES.map((d) => (
                <button key={d.id} type="button" onClick={() => setPreviewDevice(d.id)}
                  title={d.label}
                  className={cn(
                    "p-1.5 rounded-md border text-xs transition-all duration-150 cursor-pointer",
                    previewDevice === d.id
                      ? "bg-primary/10 border-primary text-primary dark:bg-[#13233F] dark:border-[#296cff]/30 dark:text-[#6EA8FF] dark:shadow-[0_0_14px_-6px_rgba(41,108,255,0.4)]"
                      : "border-border text-muted-foreground hover:text-foreground hover:border-primary/30 dark:hover:bg-[#13233F]/25",
                  )}>
                  {d.icon}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowSettings((p) => !p)}
            className={cn(
              "flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-md border border-transparent transition-all duration-150 cursor-pointer ml-auto",
              showSettings
                ? "bg-primary text-primary-foreground border-primary shadow-sm dark:bg-[#13233F] dark:text-[#6EA8FF] dark:border-[#296cff]/30 dark:shadow-[0_0_18px_-6px_rgba(41,108,255,0.45)]"
                : "bg-transparent text-foreground border-border hover:border-primary/50 dark:hover:bg-[#13233F]/25",
            )}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Settings
          </button>
        </div>
      )}

      {/* ── Main content area ──────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden bg-muted/20">

        {/* Left: tabs + content */}
        <div className={cn("flex flex-col min-w-0 transition-all duration-300", showSettings ? "flex-1" : "flex-1")}>
          {/* Tabs — match Work Order drawer (inline underline tabs + icons) */}
          <div
            className={cn(
              "h-auto min-h-0 w-full flex flex-nowrap overflow-x-auto overflow-y-hidden overscroll-x-contain justify-start gap-1 rounded-none p-0 border-0 border-b border-border dark:border-[#25324C] shrink-0 z-[11] px-5 py-2 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            )}
          >
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cnDrawerTabButton(activeTab === tab.id)}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab body */}
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
            {activeTab === "info" && (
              <div className="space-y-5">
                {!editing ? (
                  <ServiceLifecycleTimeline title="Service timeline" events={invoiceLifecycleEvents} />
                ) : null}
                {!editing ? (
                  <RecentCommunicationsCard
                    entityType="invoice"
                    entityId={invoice.id}
                    customerId={invoice.customerId}
                    limit={4}
                    title="Recent communications"
                    description="Invoice emails, payment reminders, and automation runs tied to this invoice."
                  />
                ) : null}
                <InfoTab
                  invoice={invoice}
                  editing={editing}
                  draft={draft}
                  draftItems={draftItems}
                  setDraftItems={setDraftItems}
                  setField={setField}
                  organizationName={documentBranding.organizationName}
                  showFinancials={showFinancials}
                  onApplyReminder={handleApplyReminder}
                  organizationId={orgStatus === "ready" ? organizationId : null}
                  catalogLineActions={
                    editing && orgStatus === "ready" && organizationId ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1.5"
                        onClick={() => setCatalogPickerOpen(true)}
                      >
                        <PackageSearch className="w-3.5 h-3.5" />
                        Add from catalog
                      </Button>
                    ) : null
                  }
                />
              </div>
            )}
            {activeTab === "payments" && <PaymentsTab invoice={invoice} pushToast={toast} />}
            {activeTab === "files"       && <FilesTab      invoice={invoice} />}
            {activeTab === "comments"    && <CommentsTab />}
            {activeTab === "work-orders" && <WorkOrdersTab invoice={invoice} />}
            {activeTab === "activity"    && <ActivityTab   invoice={invoice} />}
          </div>
        </div>

        {/* Right: Settings panel */}
        {showSettings && !editing && (
          <div className="w-64 shrink-0 border-l border-border dark:border-[#25324C] flex flex-col">
            <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
              <div className="flex items-center gap-2">
                <Settings className="w-3.5 h-3.5 text-muted-foreground" />
                <span className="text-xs font-semibold text-foreground">Display Settings</span>
              </div>
              <button type="button" onClick={() => setShowSettings(false)} className="p-0.5 rounded hover:bg-muted transition-colors cursor-pointer">
                <X className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-4">
              <SettingsPanel settings={settings} onChange={setSettings} />
            </div>
          </div>
        )}
      </div>

      {/* ── Preview overlay ────────────────────────────────────────────────── */}
      {showPreview && !editing && showFinancials && (
        <div className="border-t border-border bg-muted/20 shrink-0 overflow-y-auto" style={{ maxHeight: "55vh" }}>
          <div className="px-5 py-5">
            <InvoicePreview
              invoice={invoice}
              settings={settings}
              device={previewDevice}
              documentBranding={documentBranding}
            />
          </div>
        </div>
      )}

      {/* ── Toasts ─────────────────────────────────────────────────────────── */}
      {toasts.length > 0 && (
        <div className={cn(BR_STACK_CLEAR_AIDEN, "z-[200] flex flex-col gap-2 pointer-events-none")}>
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                "flex items-center gap-2 px-4 py-3 rounded-lg text-xs font-medium shadow-lg pointer-events-auto",
                t.kind === "error"
                  ? "bg-destructive text-destructive-foreground border border-destructive/30"
                  : "bg-foreground text-background",
              )}
            >
              {t.kind === "error" ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[color:var(--status-success)]" />
              )}
              {t.message}
            </div>
          ))}
        </div>
      )}

      {/* ── Modals ─────────────────────────────────────────────────────────── */}
      {modal === "email" && (
        <EmailModal
          invoice={invoice}
          variant={emailVariant}
          organizationId={organizationId}
          organizationName={documentBranding.organizationName}
          refreshInvoices={refreshInvoices}
          onClose={() => setModal(null)}
          onSent={() =>
            toast(
              emailVariant === "resend" ?
                "Invoice resent — customer notified by email."
              : "Invoice sent to the customer by email.",
            )
          }
          onError={(msg) => toast(`Could not send email: ${msg}`, "error")}
        />
      )}
      {modal === "sms" && (
        <SmsModal
          invoice={invoice}
          organizationName={documentBranding.organizationName}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "payment" && (
        <PaymentModal
          key={invoice.id}
          invoice={invoice}
          onClose={() => setModal(null)}
          onSuccess={(msg) => toast(msg)}
          onError={(msg) => toast(msg, "error")}
        />
      )}

      <AddFromCatalogDialog
        open={catalogPickerOpen}
        onOpenChange={setCatalogPickerOpen}
        organizationId={orgStatus === "ready" ? organizationId : null}
        onPick={(row, qty) => appendCatalogInvoiceLine(row, qty)}
      />

      <AlertDialog open={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive this invoice?</AlertDialogTitle>
            <AlertDialogDescription>
              The invoice will be hidden from the default invoice list. Archived rows remain in your database.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archiveBusy}>Cancel</AlertDialogCancel>
            <Button variant="destructive" disabled={archiveBusy} onClick={() => void confirmArchiveInvoice()}>
              {archiveBusy ? "Archiving…" : "Archive"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={destructiveDialog != null} onOpenChange={(open) => !open && setDestructiveDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {destructiveDialog === "void" ? "Void this invoice?" : "Mark this invoice as paid?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {destructiveDialog === "void" ?
                "Void invoices cannot collect payment in EQUIP:OPS. This status change is intended for invoices that should not be collected."
              : "This records the invoice balance as paid. Confirm the customer has satisfied the balance."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant={destructiveDialog === "void" ? "destructive" : "default"}
              className="cursor-pointer"
              onClick={() =>
                destructiveDialog === "void" ? void executeVoidFromDialog() : void executeMarkPaidFromDialog()
              }
            >
              {destructiveDialog === "void" ? "Void invoice" : "Mark paid"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
