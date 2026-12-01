import { recordSubmission, getPool } from "../db.js";
import {
  resolveAkHash,
  isCoteriePilotState,
} from "../config/coterieAkHash.js";
import { resolveRegistryEntry } from "../config/coterieRegistry.js";
import {
  isCoterieConfigured,
  createApplication,
  createBindableQuote,
  buildApplicationPayload,
  buildBindableQuotePayload,
  shouldRouteToTraditionalRail,
  extractApplicationSummary,
  extractQuoteSummary,
  isProducerNotLicensedError,
  coterieAuthFailureMessage,
  CoterieApiError,
} from "./coterieService.js";

function normalizeFormData(body = {}) {
  return body.data || body.formData || body.fields || body || {};
}

function pickPrimaryEmail(form) {
  return form.contact_email || form.email || form.applicant_email || null;
}

function resolveApplicationTypes(form, segment, businessClassKey) {
  const entry = resolveRegistryEntry(segment, businessClassKey);
  const rawTypes =
    form.application_types ||
    form.applicationTypes ||
    form.coverage_types ||
    null;
  if (rawTypes) {
    const list = Array.isArray(rawTypes)
      ? rawTypes
      : String(rawTypes)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    if (list.length) return list;
  }
  const isNonOwner =
    form.is_owner === false ||
    form.is_owner === "no" ||
    String(form.is_owner).toLowerCase() === "false";
  if (isNonOwner) {
    return entry?.employeeApplicationTypes || ["GL"];
  }
  return entry?.defaultApplicationTypes || ["BOP"];
}

const CONNECTQUOTE_SEGMENTS = new Set([
  "electrical",
  "fitness",
  "plumber",
  "hvac",
  "beauty",
  "cleaning",
  "pet",
  "painter",
]);

export async function processConnectQuoteIntake(body, reqMeta = {}) {
  const form = normalizeFormData(body);
  const segment = String(body.segment || form.segment || "electrical")
    .trim()
    .toLowerCase();
  const businessClassKey =
    body.business_class ||
    form.business_class ||
    form.coterie_business_class ||
    "electric_contracting";
  const state =
    form.premise_state ||
    form.physical_state ||
    form.state ||
    form.businessState ||
    null;

  if (!CONNECTQUOTE_SEGMENTS.has(segment)) {
    return {
      ok: false,
      status: 400,
      error: "CONNECTQUOTE_SEGMENT_NOT_SUPPORTED",
      message: `ConnectQuote does not support segment "${segment}".`,
    };
  }

  if (!isCoteriePilotState(state)) {
    return {
      ok: false,
      status: 400,
      error: "CONNECTQUOTE_STATE_NOT_SUPPORTED",
      message: "ConnectQuote v1 is CO only.",
      rail: "traditional",
    };
  }

  const akHash = resolveAkHash(segment, businessClassKey);
  if (akHash === null || akHash === undefined) {
    return {
      ok: true,
      rail: "traditional",
      reason:
        akHash === null
          ? "business_class_disqualified"
          : "business_class_unknown",
      message: "Route to traditional intake — no Coterie AKHash for this class.",
    };
  }

  const registryEntry = resolveRegistryEntry(segment, businessClassKey);

  const primaryEmail = pickPrimaryEmail(form);
  if (!primaryEmail) {
    return {
      ok: false,
      status: 400,
      error: "EMAIL_REQUIRED",
      message: "contact_email is required for ConnectQuote intake.",
    };
  }

  let submissionPublicId = body.submission_public_id || null;
  let submissionId = null;

  if (!submissionPublicId) {
    const sourceDomain =
      body.site_domain || reqMeta.origin || reqMeta.host || "unknown";
    const dbResult = await recordSubmission({
      segment,
      sourceDomain,
      sourceForm: body.bundle_id || "connectquote",
      rawSubmission: {
        ...form,
        segment,
        business_class: businessClassKey,
        quote_rail: "coterie",
        site_domain: body.site_domain,
        traffic_source: form.traffic_source || form.src || null,
        campaign_id: form.campaign_id || form.cid || null,
        cq_session_id: body.cq_session_id || null,
      },
      primaryEmail,
      primaryPhone: form.phone || form.contact_phone || null,
      firstName: form.first_name || form.applicant_first_name || null,
      lastName: form.last_name || form.applicant_last_name || null,
    });

    if (dbResult) {
      submissionPublicId = dbResult.submissionPublicId;
      submissionId = dbResult.submissionId;
    }
  } else {
    const pool = getPool();
    if (pool) {
      const r = await pool.query(
        `SELECT submission_id FROM submissions WHERE submission_public_id = $1 LIMIT 1`,
        [submissionPublicId],
      );
      submissionId = r.rows[0]?.submission_id || null;
      if (submissionId) {
        try {
          await pool.query(
            `
              UPDATE submissions
              SET raw_submission_json = raw_submission_json || $2::jsonb
              WHERE submission_id = $1
            `,
            [
              submissionId,
              JSON.stringify({
                ...form,
                segment,
                business_class: businessClassKey,
                quote_rail: "coterie",
                traffic_source: form.traffic_source || form.src || null,
                campaign_id: form.campaign_id || form.cid || null,
                cq_session_id: body.cq_session_id || null,
              }),
            ],
          );
        } catch (updErr) {
          console.warn(
            "[coterie intake] requote submission merge:",
            updErr.message || updErr,
          );
        }
      }
    }
  }

  const isNonOwner =
    form.is_owner === false ||
    form.is_owner === "no" ||
    String(form.is_owner).toLowerCase() === "false";

  if (registryEntry?.ownerOnly && isNonOwner) {
    await appendCoterieTimeline(submissionId, "coterie.rail_traditional", {
      submission_public_id: submissionPublicId,
      reason: "employee_not_owner",
    });
    return {
      ok: true,
      rail: "traditional",
      reason: "employee_not_owner",
      submission_public_id: submissionPublicId,
      message:
        "Instant quotes are for business owners. Email our team for employee / non-owner coverage.",
    };
  }

  if (!isCoterieConfigured()) {
    return {
      ok: true,
      rail: "coterie",
      submission_public_id: submissionPublicId,
      submission_id: submissionId,
      coterie: {
        configured: false,
        message:
          "Submission recorded; Coterie API env not set on this service.",
      },
    };
  }

  let applicationResponse;
  try {
    applicationResponse = await createApplication(
      buildApplicationPayload(form, {
        akHash,
        applicationExternalId: submissionPublicId,
      }),
    );
  } catch (err) {
    console.error("[coterie intake] createApplication failed:", err);
    return {
      ok: false,
      status: err instanceof CoterieApiError ? err.status || 502 : 502,
      error: "COTERIE_APPLICATION_FAILED",
      submission_public_id: submissionPublicId,
      message: coterieAuthFailureMessage(err),
      coterie: {
        code: err instanceof CoterieApiError ? err.code : undefined,
      },
    };
  }

  const appSummary = extractApplicationSummary(applicationResponse);
  const applicationTypes = resolveApplicationTypes(
    form,
    segment,
    businessClassKey,
  );

  if (
    Array.isArray(appSummary.availablePolicyTypes) &&
    appSummary.availablePolicyTypes.length === 0
  ) {
    await appendCoterieTimeline(submissionId, "coterie.appetite_excluded", {
      submission_public_id: submissionPublicId,
    });
    return {
      ok: true,
      rail: "traditional",
      reason: "no_policy_types",
      submission_public_id: submissionPublicId,
      coterie: appSummary,
    };
  }

  await appendCoterieTimeline(submissionId, "coterie.application_created", {
    submission_public_id: submissionPublicId,
    applicationId: appSummary.applicationId,
    availablePolicyTypes: appSummary.availablePolicyTypes,
  });

  let bindableResponse = null;
  let quoteSummary = null;
  let bindBlocked = null;

  if (appSummary.applicationId) {
    const types = applicationTypes.filter((t) =>
      appSummary.availablePolicyTypes?.includes(t),
    );
    const quoteBody = buildBindableQuotePayload(
      { ...form, segment },
      {
        akHash,
        applicationId: appSummary.applicationId,
        applicationTypes: types.length ? types : applicationTypes,
      },
    );

    try {
      bindableResponse = await createBindableQuote(quoteBody);
      quoteSummary = extractQuoteSummary(bindableResponse);
      quoteSummary.applicationId = appSummary.applicationId;

      if (shouldRouteToTraditionalRail(bindableResponse)) {
        await appendCoterieTimeline(submissionId, "coterie.appetite_excluded", {
          submission_public_id: submissionPublicId,
          declinations:
            bindableResponse?.underwritingInformation?.declinations,
        });
        return {
          ok: true,
          rail: "traditional",
          reason: "coterie_declined",
          submission_public_id: submissionPublicId,
          coterie: { ...appSummary, quote: quoteSummary },
        };
      }

      if (quoteSummary.isSuccess) {
        await appendCoterieTimeline(submissionId, "coterie.bindable_quote", {
          submission_public_id: submissionPublicId,
          applicationId: appSummary.applicationId,
          quoteId: quoteSummary.quoteId,
          premium: quoteSummary.premium,
          business_class: businessClassKey,
          application_types: applicationTypes,
          form_snapshot: {
            annual_sales: form.annual_sales ?? form.sales ?? null,
            payroll: form.payroll ?? form.annual_payroll ?? null,
            is_owner: form.is_owner ?? null,
            premise_state: state,
          },
        });
        await persistCoterieSession(submissionId, {
          submission_public_id: submissionPublicId,
          applicationId: appSummary.applicationId,
          quoteId: quoteSummary.quoteId,
          contactEmail: primaryEmail,
          contactFirstName: String(form.first_name || "").trim() || null,
          contactLastName: String(form.last_name || "").trim() || null,
          quoteSummary,
        });
      }
    } catch (err) {
      if (isProducerNotLicensedError(err)) {
        bindBlocked = {
          code: err.code || "E0122",
          message: err.message,
          retryWhen: "coterie_co_producer_license_enabled",
        };
        await appendCoterieTimeline(
          submissionId,
          "coterie.bindable_blocked",
          bindBlocked,
        );
      } else {
        console.error("[coterie intake] createBindableQuote failed:", err);
        return {
          ok: false,
          status: err instanceof CoterieApiError ? err.status || 502 : 502,
          error: "COTERIE_BINDABLE_FAILED",
          submission_public_id: submissionPublicId,
          message: err.message || "Coterie bindable quote failed",
          coterie: {
            ...appSummary,
            code: err instanceof CoterieApiError ? err.code : undefined,
          },
        };
      }
    }
  }

  return {
    ok: true,
    rail: "coterie",
    submission_public_id: submissionPublicId,
    coterie: {
      ...appSummary,
      quote: quoteSummary,
      bindBlocked,
      payment: quoteSummary?.isSuccess
        ? {
            quoteId: quoteSummary.quoteId,
            premium: quoteSummary.premium,
            monthlyOwed: quoteSummary.monthlyOwed,
            totalYearlyOwed: quoteSummary.totalYearlyOwed,
            applicationUrl: quoteSummary.applicationUrl,
          }
        : null,
    },
  };
}

async function persistCoterieSession(submissionId, payload) {
  if (!submissionId) return;
  const pool = getPool();
  if (!pool) return;
  try {
    await pool.query(
      `
        INSERT INTO timeline_events (
          submission_id, event_type, event_label, event_payload_json, created_by
        )
        VALUES ($1, 'coterie.session', 'Coterie quote session', $2, 'system')
      `,
      [submissionId, payload],
    );
  } catch (err) {
    console.error("[coterie intake] session persist error:", err.message || err);
  }
}

async function appendCoterieTimeline(submissionId, eventType, payload) {
  if (!submissionId) return;
  const pool = getPool();
  if (!pool) return;
  try {
    await pool.query(
      `
        INSERT INTO timeline_events (
          submission_id, event_type, event_label, event_payload_json, created_by
        )
        VALUES ($1, $2, $3, $4, 'system')
      `,
      [submissionId, eventType, eventType.replace(/\./g, " "), payload],
    );
  } catch (err) {
    console.error("[coterie intake] timeline error:", err.message || err);
  }
}

export async function loadCoterieSession(submissionPublicId) {
  const pool = getPool();
  if (!pool) return null;
  const r = await pool.query(
    `
      SELECT event_payload_json
      FROM timeline_events te
      JOIN submissions s ON s.submission_id = te.submission_id
      WHERE s.submission_public_id = $1
        AND te.event_type = 'coterie.session'
      ORDER BY te.created_at DESC
      LIMIT 1
    `,
    [submissionPublicId],
  );
  return r.rows[0]?.event_payload_json || null;
}

export async function resolveSubmissionContactEmail(
  submissionPublicId,
  override = null,
) {
  const trimmed = String(override || "").trim();
  if (trimmed) return trimmed;

  const session = await loadCoterieSession(submissionPublicId);
  const fromSession = String(session?.contactEmail || "").trim();
  if (fromSession) return fromSession;

  const pool = getPool();
  if (!pool || !submissionPublicId) return null;

  const r = await pool.query(
    `
      SELECT primary_email, raw_submission_json
      FROM submissions
      WHERE submission_public_id = $1
      LIMIT 1
    `,
    [submissionPublicId],
  );
  const row = r.rows[0];
  if (!row) return null;

  const fromPrimary = String(row.primary_email || "").trim();
  if (fromPrimary) return fromPrimary;

  const raw = row.raw_submission_json || {};
  return (
    String(raw.contact_email || raw.email || raw.applicant_email || "").trim() ||
    null
  );
}

function premiumCents(summary) {
  const n = Number(summary?.premium ?? summary?.totalYearlyOwed ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export async function loadSubmissionContactName(submissionPublicId) {
  const pool = getPool();
  if (!pool || !submissionPublicId) return null;
  const r = await pool.query(
    `
      SELECT c.first_name, c.last_name
      FROM submissions s
      JOIN clients c ON c.client_id = s.client_id
      WHERE s.submission_public_id = $1
      LIMIT 1
    `,
    [submissionPublicId],
  );
  const row = r.rows[0];
  if (!row) return null;
  return {
    firstName: String(row.first_name || "").trim(),
    lastName: String(row.last_name || "").trim(),
  };
}

/**
 * Write the typed name onto the client and the carrier quote before bind.
 * A quote taken without a name is rebuilt so the bound quote is not "Insured Contact".
 */
export async function applyConnectQuoteContactName({
  submissionPublicId,
  firstName,
  lastName,
}) {
  const first = String(firstName || "").trim();
  const last = String(lastName || "").trim();
  if (!first || !last) {
    return {
      ok: false,
      status: 400,
      error: "NAME_REQUIRED",
      message: "Enter your first and last name before payment.",
    };
  }
  if (!submissionPublicId) {
    return { ok: false, status: 400, error: "SUBMISSION_REQUIRED" };
  }

  const pool = getPool();
  if (!pool) return { ok: false, status: 503, error: "DB_UNAVAILABLE" };

  const found = await pool.query(
    `
      SELECT submission_id, client_id, segment, raw_submission_json
      FROM submissions
      WHERE submission_public_id = $1
      LIMIT 1
    `,
    [submissionPublicId],
  );
  const sub = found.rows[0];
  if (!sub) return { ok: false, status: 404, error: "SESSION_NOT_FOUND" };

  const form = {
    ...(sub.raw_submission_json || {}),
    first_name: first,
    last_name: last,
    segment: sub.segment,
  };
  const session = await loadCoterieSession(submissionPublicId);
  const alreadyNamed =
    session?.contactFirstName === first &&
    session?.contactLastName === last &&
    session?.quoteId;

  await pool.query(
    `
      UPDATE clients
      SET first_name = $2, last_name = $3, updated_at = NOW()
      WHERE client_id = $1
    `,
    [sub.client_id, first, last],
  );
  await pool.query(
    `
      UPDATE submissions
      SET raw_submission_json = COALESCE(raw_submission_json, '{}'::jsonb) || $2::jsonb
      WHERE submission_id = $1
    `,
    [sub.submission_id, JSON.stringify({ first_name: first, last_name: last })],
  );

  if (alreadyNamed || !session?.applicationId || !isCoterieConfigured()) {
    return {
      ok: true,
      quote_id: session?.quoteId || null,
      premium: session?.quoteSummary?.premium ?? null,
      premium_changed: false,
      quote: session?.quoteSummary || null,
    };
  }

  const types = Array.isArray(form.application_types) && form.application_types.length
    ? form.application_types
    : ["BOP"];
  const akHash = resolveAkHash(sub.segment, form.business_class);
  if (!akHash) {
    return {
      ok: false,
      status: 400,
      error: "QUOTE_REFRESH_FAILED",
      message: "Could not attach your name to this quote.",
    };
  }

  let bindableResponse;
  try {
    bindableResponse = await createBindableQuote(
      buildBindableQuotePayload(form, {
        akHash,
        applicationId: session.applicationId,
        applicationTypes: types,
      }),
    );
  } catch (err) {
    console.error("[coterie contact-name] requote failed:", err);
    return {
      ok: false,
      status: err instanceof CoterieApiError ? err.status || 502 : 502,
      error: "COTERIE_REQUOTE_FAILED",
      message: "Could not attach your name to this quote. Nothing was charged.",
    };
  }

  const quoteSummary = extractQuoteSummary(bindableResponse);
  quoteSummary.applicationId = session.applicationId;
  if (!quoteSummary.isSuccess || !quoteSummary.quoteId || shouldRouteToTraditionalRail(bindableResponse)) {
    return {
      ok: false,
      status: 400,
      error: "COTERIE_REQUOTE_FAILED",
      message: "Could not attach your name to this quote. Nothing was charged.",
    };
  }

  const previous = premiumCents(session.quoteSummary);
  const next = premiumCents(quoteSummary);
  const premiumChanged = previous > 0 && next > 0 && previous !== next;

  await persistCoterieSession(sub.submission_id, {
    ...session,
    quoteId: quoteSummary.quoteId,
    contactFirstName: first,
    contactLastName: last,
    quoteSummary,
    nameAppliedAt: new Date().toISOString(),
  });

  return {
    ok: true,
    quote_id: quoteSummary.quoteId,
    premium: quoteSummary.premium,
    premium_changed: premiumChanged,
    quote: quoteSummary,
  };
}
