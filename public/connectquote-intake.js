/* ConnectQuote extended intake — shared across segment Netlify sites */
(function () {
  const cfg = window.CONNECTQUOTE || {};
  const API = (
    new URLSearchParams(location.search).get("api") ||
    cfg.api ||
    "https://cid-pdf-api.onrender.com"
  ).replace(/\/$/, "");
  const SEGMENT = cfg.segment || "electrical";
  const ASSET_V = "20260930c";

  /** Inbox for manual quotes when no long-form intake (see segmentAgentInbox.js). */
  const SEGMENT_AGENT_EMAIL = {
    bar: "quote@barinsurancedirect.com",
    roofer: "quotes@roofingcontractorinsurancedirect.com",
    plumber: "quotes@plumberinsurancedirect.com",
    hvac: "quotes@hvacinsurancedirect.com",
    fitness: "quotes@fitnessinsurancedirect.com",
    electrical: "quotes@electricalinsurancedirect.com",
    beauty: "quotes@beautyinsurancedirect.com",
    cleaning: "quotes@cleaninginsurancedirect.com",
    pet: "quotes@petserviceinsurancedirect.com",
    painter: "quotes@painterinsurancedirect.com",
  };

  /** Segments with supplement long-form at index.html (not ConnectQuote-only). */
  const SEGMENTS_WITH_LONG_FORM = new Set([
    "plumber",
    "hvac",
    "fitness",
  ]);

  function agentInboxEmail() {
    return cfg.agentEmail || SEGMENT_AGENT_EMAIL[SEGMENT] || null;
  }

  function hasLongFormIntake() {
    if (cfg.longForm === true) return true;
    if (cfg.longForm === false) return false;
    return SEGMENTS_WITH_LONG_FORM.has(SEGMENT);
  }

  const CHANNEL_QUERY_KEYS = ["ch", "src", "utm_source"];
  const CQ_SESSION_KEY = "cq_session_id";
  const CQ_PV_KEY = "cq_page_view_sent";

  /** Keep in sync with src/outreach/attributionParams.js — `seq` is email step; `st` is state (CO). */
  function readSequenceStep() {
    const p = new URLSearchParams(location.search);
    const seq = p.get("seq");
    if (!seq) return null;
    const n = Number(seq);
    if (!Number.isInteger(n) || n < 1 || n > 9) return null;
    return n;
  }

  function readGeoState() {
    const el = $("state");
    if (el && /^[A-Za-z]{2}$/.test(String(el.value || "").trim())) {
      return String(el.value).trim().toUpperCase();
    }
    const st = new URLSearchParams(location.search).get("st");
    if (st && /^[A-Za-z]{2}$/.test(st)) return st.toUpperCase();
    return null;
  }

  function cqSessionId() {
    try {
      let id = sessionStorage.getItem(CQ_SESSION_KEY);
      if (!id) {
        id =
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : "cq-" + Math.random().toString(36).slice(2) + Date.now();
        sessionStorage.setItem(CQ_SESSION_KEY, id);
      }
      return id;
    } catch (_) {
      return "cq-" + Math.random().toString(36).slice(2) + Date.now();
    }
  }

  function cqEventsUrl() {
    const host = String(location.hostname || "").toLowerCase();
    if (
      host.includes("insurancedirect.com") ||
      host.endsWith(".netlify.app") ||
      host === "localhost" ||
      host === "127.0.0.1"
    ) {
      return "/api/cq/events";
    }
    return API.replace(/\/$/, "") + "/api/cq/events";
  }

  function prefillPresenceMeta() {
    const p = new URLSearchParams(location.search);
    const keys = ["fn", "ln", "em", "zp", "ph", "ad", "ct", "bc", "cid", "ch", "seq", "partner"];
    const out = {};
    keys.forEach((k) => {
      out[k] = !!(p.get(k) && String(p.get(k)).trim());
    });
    return out;
  }

  const cqAnalytics = {
    lastStep: "landing",
    engaged: false,
    disqualifiedFlag: false,
    quoteRequested: false,
    quoteReturned: false,
    bindClicked: false,
    loadStart: typeof performance !== "undefined" ? performance.now() : 0,
    stepsDone: new Set(),

    submissionPublicId() {
      return String(session.submission_public_id || "").trim() || null;
    },

    computeFunnelStage() {
      if (this.disqualifiedFlag) return "disqualified";
      if (this.bindClicked) return "bind_clicked";
      if (this.quoteReturned && !this.bindClicked) return "quoted_unbound";
      if (this.quoteRequested && !this.quoteReturned) return "quote_pending";
      if (this.stepsDone.size >= 1) return "semi_filled";
      if (this.engaged) return "open_engaged";
      return "open";
    },

    funnelMeta(extra) {
      const meta = {
        funnel_stage: this.computeFunnelStage(),
        step_count: this.stepsDone.size,
        steps_completed: Array.from(this.stepsDone),
        submission_public_id: this.submissionPublicId(),
      };
      if (extra && typeof extra === "object") {
        Object.assign(meta, extra);
      }
      return meta;
    },

    basePayload() {
      const p = new URLSearchParams(location.search);
      const channel =
        readChannelParam(p) ||
        String($("traffic_source")?.value || "").trim() ||
        null;
      const payload = {
        session_id: cqSessionId(),
        segment: SEGMENT,
        state: readGeoState(),
        cid:
          String($("campaign_id")?.value || "").trim() ||
          p.get("cid") ||
          null,
        ch: p.get("ch") || channel,
        src: p.get("src") || channel,
        st: readSequenceStep(),
        user_agent: navigator.userAgent,
        referrer: document.referrer || null,
        is_mobile: /Mobi|Android/i.test(navigator.userAgent || ""),
        ts: new Date().toISOString(),
        email: readVisitEmail() || null,
        display_name: readVisitName() || null,
      };
      const subId = this.submissionPublicId();
      if (subId) payload.submission_public_id = subId;
      return payload;
    },

    track(event, step, meta) {
      const payload = {
        ...this.basePayload(),
        event,
        step: step || this.lastStep || null,
      };
      if (meta && typeof meta === "object") payload.meta = meta;
      const url = cqEventsUrl();
      const body = JSON.stringify(payload);
      try {
        if (navigator.sendBeacon) {
          const ok = navigator.sendBeacon(
            url,
            new Blob([body], { type: "application/json" }),
          );
          if (ok) return;
        }
      } catch (_) {
        /* fetch fallback */
      }
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(function () {});
    },

    markEngaged(source) {
      if (this.engaged) return;
      this.engaged = true;
      this.track("engaged", source || this.lastStep);
    },

    stepComplete(stepId) {
      if (this.stepsDone.has(stepId)) return;
      this.stepsDone.add(stepId);
      this.lastStep = stepId;
      this.markEngaged("step_" + stepId);
      this.track("step_complete", stepId);
    },

    disqualified(reason) {
      this.disqualifiedFlag = true;
      this.lastStep = "disqualified";
      this.track("disqualified", reason || "unknown", this.funnelMeta());
    },
  };

  function wireCqStepField(id, stepId, validate) {
    const el = $(id);
    if (!el || el.dataset.cqStepBound === "1") return;
    el.dataset.cqStepBound = "1";
    const check = function () {
      if (validate ? validate() : String(el.value || "").trim()) {
        cqAnalytics.stepComplete(stepId);
      }
    };
    el.addEventListener("change", check);
    el.addEventListener("blur", check);
  }

  function wireCqAnalytics() {
    let skipPageView = false;
    try {
      skipPageView = sessionStorage.getItem(CQ_PV_KEY) === "1";
      if (!skipPageView) sessionStorage.setItem(CQ_PV_KEY, "1");
    } catch (_) {
      skipPageView = false;
    }

    if (!skipPageView) {
      const loadMs = Math.round(
        (typeof performance !== "undefined" ? performance.now() : 0) -
          cqAnalytics.loadStart,
      );
      cqAnalytics.track("page_view", "landing", {
        load_ms: loadMs,
        prefill_present: prefillPresenceMeta(),
      });
    }

    const engageOnce = function (source) {
      return function () {
        cqAnalytics.markEngaged(source);
      };
    };
    ["focusin", "touchstart", "click"].forEach(function (ev) {
      document.addEventListener(ev, engageOnce(ev), { once: true, passive: true });
    });
    window.addEventListener("scroll", engageOnce("scroll"), {
      once: true,
      passive: true,
    });

    window.addEventListener("pagehide", function () {
      cqAnalytics.track("exit", cqAnalytics.lastStep, cqAnalytics.funnelMeta());
    });

    wireCqStepField("business_class", "business_class");
    wireCqStepField("is_owner", "is_owner");
    wireCqStepField("num_employees", "employees");

    (function wireCompositeStep(fieldIds, stepId, validate) {
      const check = function () {
        if (validate()) cqAnalytics.stepComplete(stepId);
      };
      fieldIds.forEach(function (id) {
        const el = $(id);
        if (!el) return;
        el.addEventListener("change", check);
        el.addEventListener("blur", check);
      });
    })(
      ["first_name", "last_name", "contact_email"],
      "contact",
      function () {
        const fn = String($("first_name")?.value || "").trim();
        const ln = String($("last_name")?.value || "").trim();
        const em = String($("contact_email")?.value || "").trim();
        return fn && ln && em && validateOutreachEmail(em).ok;
      },
    );

    (function wireCompositeStep(fieldIds, stepId, validate) {
      const check = function () {
        if (validate()) cqAnalytics.stepComplete(stepId);
      };
      fieldIds.forEach(function (id) {
        const el = $(id);
        if (!el) return;
        el.addEventListener("change", check);
        el.addEventListener("blur", check);
      });
    })(
      ["insured_name", "premise_street", "premise_city", "state", "zip"],
      "location",
      function () {
        return ["insured_name", "premise_street", "premise_city", "state", "zip"].every(
          function (id) {
            return String($(id)?.value || "").trim();
          },
        );
      },
    );
  }

  function wireCqCoverageStepOnce() {
    const host = $("cq-coverage") || $("cq-dynamic");
    if (!host || host.dataset.cqCovBound === "1") return;
    host.dataset.cqCovBound = "1";
    host.addEventListener(
      "change",
      function (e) {
        if (e.target && e.target.matches("[data-cov-id]")) {
          cqAnalytics.stepComplete("coverage");
        }
      },
      true,
    );
  }

  /** Keep in sync with src/outreach/normalizeUsPhone.js */
  function normalizeUsPhone(raw) {
    if (raw == null || raw === "") return "";
    let digits = String(raw).replace(/\D+/g, "");
    if (!digits) return "";
    if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
    if (digits.length > 10) digits = digits.slice(-10);
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "";
    return digits;
  }

  /** Keep in sync with src/outreach/outreachEmailValidation.js */
  function validateOutreachEmail(email) {
    const raw = String(email || "").trim().toLowerCase();
    if (!raw) return { ok: false, reason: "empty" };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      return { ok: false, reason: "bad_format" };
    }
    const blockedLocal = [/^noreply@/i, /^no-reply@/i, /^donotreply@/i, /^mailer-daemon@/i, /^postmaster@/i];
    const blockedDomains = [
      /sentry-next\.wixpress\.com$/i,
      /ingest\.[a-z0-9.-]*sentry\.io$/i,
      /\.sentry\.io$/i,
      /^broadly\.com$/i,
      /review\.broadly\.com$/i,
      /^nva\.com$/i,
      /^wixpress\.com$/i,
      /^example\.com$/i,
      /^test\.com$/i,
    ];
    const blockedSubstrings = [
      "sentry-next",
      "ingest.us.sentry",
      "ingest.sentry",
      "@sentry.",
      "wixpress.com",
      "telemetry",
      "analytics@",
      "unsubscribe@",
    ];
    for (const re of blockedLocal) {
      if (re.test(raw)) return { ok: false, reason: "blocked_local" };
    }
    const domain = raw.split("@")[1] || "";
    for (const re of blockedDomains) {
      if (re.test(domain)) return { ok: false, reason: "blocked_domain" };
    }
    for (const sub of blockedSubstrings) {
      if (raw.includes(sub)) return { ok: false, reason: "blocked_substring" };
    }
    const local = raw.split("@")[0] || "";
    if (local.includes("sentry") && domain.includes("wix")) {
      return { ok: false, reason: "sentry_wix" };
    }
    return { ok: true };
  }

  function readVisitName() {
    const typed = String($("insured_name")?.value || "").trim();
    const fromUrl = new URLSearchParams(location.search).get("bn") || "";
    return (typed || String(fromUrl).trim()).slice(0, 120);
  }

  function readVisitEmail() {
    const typed = normalizePrefillEmail($("contact_email")?.value || "");
    if (typed) return typed;
    return normalizePrefillEmail(new URLSearchParams(location.search).get("em") || "");
  }

  function normalizePrefillEmail(raw) {
    const formatted = prefillValue("em", raw);
    if (!formatted) return "";
    const normalized = String(formatted).trim().toLowerCase();
    return validateOutreachEmail(normalized).ok ? normalized : "";
  }

  function hasOtherPrefill(excludeId) {
    return [
      "first_name",
      "last_name",
      "contact_email",
      "insured_name",
      "premise_street",
      "premise_city",
      "state",
      "zip",
      "contact_phone",
    ].some((id) => {
      if (id === excludeId) return false;
      const el = $(id);
      return el && (el.classList.contains("prefilled") || String(el.value || "").trim());
    });
  }

  /** Keep in sync with src/outreach/parseUsZip.js */
  function normalizeZipDigits(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    const m = s.match(/\b(\d{5})(?:-\d{4})?\b/);
    return m ? m[1] : "";
  }

  function extractUsZipFromAddress(full) {
    const matches = [...String(full || "").matchAll(/\b(\d{5})(?:-\d{4})?\b/g)];
    if (!matches.length) return "";
    return matches[matches.length - 1][1];
  }

  function isPlausibleUsZip(zip, stateAbbr) {
    const z = normalizeZipDigits(zip);
    if (!z) return false;
    const n = Number(z);
    if (!Number.isFinite(n)) return false;
    const st = String(stateAbbr || "")
      .trim()
      .toUpperCase();
    if (st === "CO") return n >= 80001 && n <= 81699;
    if (st === "TX") return n >= 73301 && n <= 88595;
    if (st === "CA") return n >= 90001 && n <= 96162;
    return n >= 501 && n <= 99950;
  }

  function resolvePrefillZip(raw, stateAbbr) {
    const fromParam = normalizeZipDigits(raw) || extractUsZipFromAddress(raw);
    if (!fromParam) return "";
    if (isPlausibleUsZip(fromParam, stateAbbr)) return fromParam;
    const fromAddress = extractUsZipFromAddress(raw);
    if (fromAddress && fromAddress !== fromParam && isPlausibleUsZip(fromAddress, stateAbbr)) {
      return fromAddress;
    }
    return "";
  }

  /** Display-only for prefilled tel field */
  function formatUsPhoneDisplay(raw) {
    const d = normalizeUsPhone(raw);
    if (!d) return "";
    return d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6);
  }

  function connectBenefitsBandHtml(context) {
    const id =
      context === "success" ? "connect-benefits-success" : "connect-benefits";
    const head =
      context === "success"
        ? "Included with your policy — <strong>Connect</strong>"
        : "Included with <strong>Connect</strong>";
    const sub =
      context === "success"
        ? "Your login is ready — COIs, policy docs, and coverage Q&amp;A in one place."
        : "Bind today — your Connect login is ready same day.";
    return `<div class="connect-benefits" id="${id}" aria-label="Included with CID Connect">
      <p class="connect-benefits-head">${head}</p>
      <p class="connect-benefits-sub">${sub}</p>
      <ul class="connect-benefits-grid">
        <li class="benefit-coi">
          <span class="connect-benefits-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>
          </span>
          <span class="connect-benefits-copy">
            <span class="connect-benefits-title">Instant COIs</span>
            <span class="connect-benefits-desc">Your COI, sent in seconds</span>
          </span>
        </li>
        <li class="benefit-covered">
          <span class="connect-benefits-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M9.5 9a2.5 2.5 0 0 1 4.2 1.8c0 1.5-2.2 1.8-2.2 3.2"/><path d="M12 17h.01"/></svg>
          </span>
          <span class="connect-benefits-copy">
            <span class="connect-benefits-title">Am I Covered?</span>
            <span class="connect-benefits-desc">Answers to your policy questions</span>
          </span>
        </li>
        <li class="benefit-home">
          <span class="connect-benefits-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18"/></svg>
          </span>
          <span class="connect-benefits-copy">
            <span class="connect-benefits-title">Policy Home</span>
            <span class="connect-benefits-desc">Your docs, one secure place</span>
          </span>
        </li>
        <li class="benefit-claims">
          <span class="connect-benefits-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
          </span>
          <span class="connect-benefits-copy">
            <span class="connect-benefits-title">Claims Help</span>
            <span class="connect-benefits-desc">Get your claim moving fast</span>
          </span>
        </li>
        <li class="benefit-renewals">
          <span class="connect-benefits-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-9-9 9 9 0 0 1 9-9c2.4 0 4.6.9 6.3 2.4"/><path d="M21 3v6h-6"/></svg>
          </span>
          <span class="connect-benefits-copy">
            <span class="connect-benefits-title">Easy Renewals</span>
            <span class="connect-benefits-desc">We\u2019ll remind you \u2014 you stay covered</span>
          </span>
        </li>
      </ul>
    </div>`;
  }

  function ensureConnectBenefits() {
    const box = $("quote-box");
    if (!box || $("connect-benefits")) return;
    const heading = box.querySelector("h2");
    if (!heading) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = connectBenefitsBandHtml("quote").trim();
    const band = wrap.firstElementChild;
    if (band) heading.insertAdjacentElement("afterend", band);
  }

  function ensureConnectBenefitsOnSuccess() {
    const box = $("success-box");
    if (!box || $("connect-benefits-success")) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = connectBenefitsBandHtml("success").trim();
    const band = wrap.firstElementChild;
    if (!band) return;
    const connectBtn = $("connect-btn");
    if (connectBtn) {
      connectBtn.insertAdjacentElement("beforebegin", band);
    } else {
      box.appendChild(band);
    }
  }

  const MONTH_LABELS = [
    ["01", "January"],
    ["02", "February"],
    ["03", "March"],
    ["04", "April"],
    ["05", "May"],
    ["06", "June"],
    ["07", "July"],
    ["08", "August"],
    ["09", "September"],
    ["10", "October"],
    ["11", "November"],
    ["12", "December"],
  ];

  const FALLBACK_CLASSES = {
    electrical: [
      {
        key: "electric_contracting",
        label: "Electrical contracting (primary work)",
      },
    ],
    plumber: [
      {
        key: "plumbing_contractor",
        label: "Plumbing contracting (primary work)",
      },
    ],
    hvac: [
      {
        key: "hvac_contractor",
        label: "HVAC contracting (primary work)",
      },
    ],
    fitness: [
      { key: "yoga_studio", label: "Yoga studio" },
      { key: "pilates_studio", label: "Pilates / mind-body studio" },
      { key: "personal_trainer", label: "Personal trainer / fitness instructor" },
    ],
    beauty: [
      { key: "hair_salon", label: "Hair salon / beauty shop" },
      { key: "barber_shop", label: "Barber shop" },
      { key: "nail_salon", label: "Nail salon" },
      { key: "esthetician", label: "Esthetician / skin care" },
    ],
    cleaning: [
      { key: "home_cleaning", label: "Home / residential cleaning" },
      { key: "carpet_cleaning", label: "Carpet / upholstery cleaning" },
    ],
    pet: [
      { key: "pet_grooming", label: "Pet grooming" },
      { key: "pet_sitting", label: "Pet sitting / boarding" },
    ],
    painter: [
      {
        key: "painting_contractor",
        label: "Painting contracting (except roof — primary work)",
      },
    ],
  };

  let stripe = null;
  let cardElement = null;
  let session = {
    submission_public_id: null,
    quote_id: null,
    email: null,
    quote: null,
    wcIntentDeclined: true,
    guardWcBound: false,
    guardPremium: null,
  };
  let demoEnabled = false;
  let paymentBindReady = false;
  let guardWcConfig = null;
  let registryCache = null;
  let currentSchema = null;

  function $(id) {
    return document.getElementById(id);
  }

  function isPartnerDemo() {
    return !!cfg.partnerDemo;
  }

  function quoteMetaSuffix(q) {
    const policy = q.policyType || "GL";
    if (q.carrier) return policy + " · " + q.carrier;
    return policy;
  }

  function sanitizeQuoteError(msg) {
    if (!msg) return msg;
    return String(msg)
      .replace(/Coterie API \d+[^.]*\.?/gi, "Unable to get a quote right now. ")
      .replace(/\bCoterie\b/gi, "quote service")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function applyPaymentSectionLabels() {
    const paySection = $("payment-section");
    if (!paySection) return;
    paySection.querySelectorAll("label").forEach((label) => {
      const t = label.textContent || "";
      if (/card details/i.test(t)) {
        label.textContent = "Card details (secure payment)";
      }
    });
  }

  function defaultStartDate() {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  }

  function redirectTraditional(message, reason) {
    cqAnalytics.disqualified(reason || "traditional");
    if (!hasLongFormIntake()) {
      showManualQuoteContact(message);
      return;
    }
    showErr(message || "This needs our detailed application — redirecting…");
    setTimeout(() => {
      const q = location.search ? location.search + "&" : "?";
      location.href = "index.html" + q + "rail=traditional&reason=" + encodeURIComponent(reason || "coterie");
    }, 2500);
  }

  function showManualQuoteContact(message) {
    const email = agentInboxEmail();
    let host = $("cq-manual-quote");
    if (!host) {
      host = document.createElement("div");
      host.id = "cq-manual-quote";
      host.className = "cq-manual-quote";
      const anchor = $("err-box");
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(host, anchor.nextSibling);
      } else {
        $("cq-form")?.appendChild(host);
      }
    }
    const intro =
      message ||
      "Instant ConnectQuote isn’t available for this situation. Our team can still help with a manual quote.";
    host.innerHTML =
      "<p><strong>" +
      escapeHtml(intro) +
      "</strong></p>" +
      (email
        ? '<p>Email <a href="mailto:' +
          escapeHtml(email) +
          "?subject=" +
          encodeURIComponent("Insurance quote request") +
          '">' +
          escapeHtml(email) +
          "</a> and we’ll follow up.</p>"
        : "<p>Please contact us and we’ll follow up.</p>");
    host.classList.add("show");
    host.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const btn = $("quote-btn");
    if (btn) btn.disabled = true;
    showErr("");
  }

  function showErr(msg) {
    const el = $("err-box");
    if (!el) return;
    el.textContent = sanitizeQuoteError(msg);
    el.classList.add("show");
  }

  function prefillValue(param, raw) {
    if (!raw) return raw;
    if (param === "em" && raw.includes("@")) {
      const at = raw.indexOf("@");
      return raw.slice(0, at).replace(/ /g, "+") + raw.slice(at);
    }
    if (param === "ph" || param === "phone") {
      return formatUsPhoneDisplay(raw) || "";
    }
    return raw;
  }

  function readChannelParam(p) {
    for (const key of CHANNEL_QUERY_KEYS) {
      const v = p.get(key);
      if (v) return v;
    }
    return "";
  }

  function normalizePartnerId(raw) {
    const id = String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/^partner-/, "");
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) return "";
    return id;
  }

  function applyAttributionFromQuery(p) {
    const channel = readChannelParam(p);
    const partnerId = normalizePartnerId(p.get("partner"));
    if (channel) $("traffic_source").value = channel;
    else if (partnerId) $("traffic_source").value = "partner-" + partnerId;
    if (p.get("cid")) $("campaign_id").value = p.get("cid");
  }

  /** Keep ch + cid in address bar — src is often stripped by Safari LTP / click trackers. */
  function persistAttributionQuery() {
    const channel = String($("traffic_source")?.value || "").trim();
    const campaign = String($("campaign_id")?.value || "").trim();
    if ((!channel || channel === "direct") && !campaign) return;

    const p = new URLSearchParams(location.search);
    if (channel && channel !== "direct") {
      p.set("ch", channel);
      if (!p.get("src")) p.set("src", channel);
    }
    if (campaign) p.set("cid", campaign);
    const partnerId = normalizePartnerId(p.get("partner"));
    if (partnerId) p.set("partner", partnerId);
    const seq = p.get("seq");
    if (seq) p.set("seq", seq);

    const qs = p.toString();
    const next = qs ? `${location.pathname}?${qs}` : location.pathname;
    const current = location.pathname + location.search;
    if (next !== current) {
      history.replaceState(null, "", next);
    }
  }

  function applyPartnerBrand() {
    if ($("cid-partner-bar")) return;
    const partnerId =
      normalizePartnerId(new URLSearchParams(location.search).get("partner")) ||
      normalizePartnerId(
        String($("traffic_source")?.value || "").startsWith("partner-")
          ? $("traffic_source").value
          : "",
      );
    if (!partnerId) return;
    const url = API.replace(/\/$/, "") + "/api/partners/" + encodeURIComponent(partnerId);
    fetch(url)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        const p = data && data.partner;
        if (!p || !p.name) return;
        const bar = document.createElement("div");
        bar.id = "cid-partner-bar";
        bar.className = "cid-partner-bar";
        if (p.logoUrl) {
          const img = document.createElement("img");
          img.src = p.logoUrl;
          img.alt = p.name;
          img.className = "cid-partner-logo";
          bar.appendChild(img);
        }
        const copy = document.createElement("div");
        copy.className = "cid-partner-copy";
        const name = document.createElement("strong");
        name.textContent = p.name;
        copy.appendChild(name);
        if (p.tagline) {
          const tag = document.createElement("span");
          tag.textContent = p.tagline;
          copy.appendChild(tag);
        }
        bar.appendChild(copy);
        const host =
          document.querySelector(".card") ||
          document.querySelector(".wrap") ||
          document.body;
        host.insertBefore(bar, host.firstChild);
      })
      .catch(function () {});
  }

  function ensureContactPhoneField() {
    if ($("contact_phone")) return;
    const emailInput = $("contact_email");
    if (!emailInput || !emailInput.parentNode) return;
    const label = document.createElement("label");
    label.setAttribute("for", "contact_phone");
    label.textContent = "Phone";
    const input = document.createElement("input");
    input.name = "contact_phone";
    input.id = "contact_phone";
    input.type = "tel";
    input.required = true;
    input.autocomplete = "tel";
    input.inputMode = "tel";
    const anchor = emailInput.nextSibling;
    emailInput.parentNode.insertBefore(label, anchor);
    emailInput.parentNode.insertBefore(input, anchor);
  }

  function ensureZipConfirmHint() {
    const zipEl = $("zip");
    if (!zipEl || $("zip-confirm-hint")) return;
    const hint = document.createElement("p");
    hint.id = "zip-confirm-hint";
    hint.className = "prefill-confirm-hint";
    hint.hidden = true;
    hint.textContent = "Confirm your ZIP — it sets your rating territory.";
    zipEl.insertAdjacentElement("afterend", hint);
  }

  function ensureEmailConfirmHint() {
    const emailEl = $("contact_email");
    if (!emailEl || $("email-confirm-hint")) return;
    const hint = document.createElement("p");
    hint.id = "email-confirm-hint";
    hint.className = "prefill-confirm-hint";
    hint.hidden = true;
    hint.textContent = "Add your email — we'll send your quote details here.";
    emailEl.insertAdjacentElement("afterend", hint);
  }

  function syncZipConfirmUi() {
    const zipEl = $("zip");
    const hint = $("zip-confirm-hint");
    if (!zipEl) return;
    const empty = !String(zipEl.value || "").trim();
    const show = empty && hasOtherPrefill("zip");
    zipEl.classList.toggle("prefill-needs-confirm", show);
    if (hint) hint.hidden = !show;
  }

  function syncEmailConfirmUi() {
    const emailEl = $("contact_email");
    const hint = $("email-confirm-hint");
    if (!emailEl) return;
    const empty = !String(emailEl.value || "").trim();
    const show = empty && hasOtherPrefill("contact_email");
    emailEl.classList.toggle("prefill-needs-confirm", show);
    if (hint) hint.hidden = !show;
  }

  function bindZipConfirmUi() {
    ensureZipConfirmHint();
    const zipEl = $("zip");
    if (!zipEl || zipEl.dataset.zipConfirmBound === "1") return;
    zipEl.dataset.zipConfirmBound = "1";
    zipEl.addEventListener("input", () => {
      zipEl.classList.remove("prefilled");
      syncZipConfirmUi();
    });
    zipEl.addEventListener("focus", () => {
      zipEl.classList.remove("prefill-needs-confirm");
    });
    syncZipConfirmUi();
  }

  function bindEmailConfirmUi() {
    ensureEmailConfirmHint();
    const emailEl = $("contact_email");
    if (!emailEl || emailEl.dataset.emailConfirmBound === "1") return;
    emailEl.dataset.emailConfirmBound = "1";
    emailEl.addEventListener("input", () => {
      emailEl.classList.remove("prefilled");
      syncEmailConfirmUi();
    });
    emailEl.addEventListener("focus", () => {
      emailEl.classList.remove("prefill-needs-confirm");
    });
    syncEmailConfirmUi();
  }

  function relaxNameRequiredFields() {
    ["first_name", "last_name"].forEach((id) => {
      const el = $(id);
      if (el) el.removeAttribute("required");
    });
  }

  function takeFieldNodes(id) {
    const el = $(id);
    if (!el || !el.parentNode) return [];
    const nodes = [];
    const label = el.previousElementSibling;
    if (label && label.tagName === "LABEL") nodes.push(label);
    nodes.push(el);
    const hint = el.nextElementSibling;
    if (
      hint &&
      (hint.classList.contains("cq-field-hint") ||
        hint.classList.contains("prefill-confirm-hint"))
    ) {
      nodes.push(hint);
    }
    return nodes;
  }

  function layoutQuoteForm() {
    const form = $("cq-form");
    if (!form || form.dataset.cqLayout === "1") return;
    form.dataset.cqLayout = "1";
    const nameInput = $("first_name");
    const nameRow = nameInput && nameInput.closest(".row");
    const pay = $("payment-section");
    if (nameRow && pay) {
      nameRow.id = "cq-name-row";
      let prompt = $("cq-name-label");
      if (!prompt) {
        prompt = document.createElement("p");
        prompt.id = "cq-name-label";
        prompt.className = "cq-name-label";
        prompt.textContent = "Name on the policy";
      }
      pay.insertBefore(prompt, pay.firstChild);
      pay.insertBefore(nameRow, prompt.nextSibling);
    }
    const streetRow = $("premise_street") && $("premise_street").closest(".row");
    const stateRow = $("state") && $("state").closest(".row");
    const ordered = [
      ...takeFieldNodes("insured_name"),
      streetRow,
      stateRow,
      ...takeFieldNodes("contact_email"),
      ...takeFieldNodes("contact_phone"),
      ...takeFieldNodes("is_owner"),
      ...takeFieldNodes("business_class"),
      ...takeFieldNodes("num_employees"),
    ].filter(Boolean);
    const marker = document.createElement("span");
    form.insertBefore(marker, form.firstChild);
    ordered.forEach((node) => {
      if (node && node.parentNode) form.insertBefore(node, marker);
    });
    marker.remove();
  }

  function contactNamesFilled() {
    return (
      String($("first_name")?.value || "").trim() &&
      String($("last_name")?.value || "").trim()
    );
  }

  function applySavedQuote(data) {
    if (data.quote_id) session.quote_id = data.quote_id;
    if (data.quote) session.quote = { ...(session.quote || {}), ...data.quote };
    if (data.quote_id || data.quote) updatePremiumDisplay();
  }

  async function saveContactName() {
    if (session.nameSaveFlight) return session.nameSaveFlight;
    session.nameSaveFlight = saveContactNameOnce().finally(() => {
      session.nameSaveFlight = null;
    });
    return session.nameSaveFlight;
  }

  async function saveContactNameOnce() {
    const first = String($("first_name")?.value || "").trim();
    const last = String($("last_name")?.value || "").trim();
    if (!first || !last) {
      return {
        ok: false,
        message: "Enter your first and last name before payment.",
      };
    }
    if (!session.submission_public_id) {
      return { ok: false, message: "Get a quote before payment." };
    }
    if (
      session.nameSavedFirst === first &&
      session.nameSavedLast === last &&
      session.quote_id
    ) {
      return {
        ok: true,
        quote_id: session.quote_id,
        premium_changed: false,
      };
    }
    const res = await fetch(API + "/api/coterie/contact-name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submission_public_id: session.submission_public_id,
        first_name: first,
        last_name: last,
      }),
    });
    const data = await res.json();
    if (!data.ok) {
      return {
        ok: false,
        message: data.message || "Could not save your name. Nothing was charged.",
      };
    }
    session.nameSavedFirst = first;
    session.nameSavedLast = last;
    applySavedQuote(data);
    if (data.premium_changed) {
      showErr("The price refreshed. Review it, then pay.");
    }
    return data;
  }

  async function scheduleGuardAfterName() {
    if (!wcIntentSelected() || session.guardStarted) return;
    if (!$("quote-box")?.classList.contains("show")) return;
    if (!contactNamesFilled()) return;
    const saved = await saveContactName();
    if (!saved?.ok) {
      if (saved?.message) showErr(saved.message);
      return;
    }
    session.guardStarted = true;
    startGuardWcWithQuote().catch((err) => {
      session.guardStarted = false;
      showErr(err.message || String(err));
    });
  }

  function wireNameForBind() {
    ["first_name", "last_name"].forEach((id) => {
      const el = $(id);
      if (!el || el.dataset.nameBindBound === "1") return;
      el.dataset.nameBindBound = "1";
      el.addEventListener("change", () => {
        if ($("quote-box")?.classList.contains("show")) scheduleGuardAfterName();
      });
    });
  }

  function stepValueLine(step) {
    if (step.id === "section-appetite") {
      const yes = step.querySelector('input[type="radio"][value="yes"]:checked');
      return yes ? "Needs the full application" : "No";
    }
    const bits = [];
    step.querySelectorAll(".cq-ext-field").forEach((el) => {
      if (!isExtendedFieldVisible(el)) return;
      if (el.dataset.currency === "true") {
        const n = readCurrencyFieldValue(el);
        if (Number.isFinite(n)) bits.push("$" + n.toLocaleString("en-US"));
        return;
      }
      if (el.tagName === "SELECT") {
        const label = el.options[el.selectedIndex]?.text || "";
        if (el.value && label) bits.push(label);
        return;
      }
      if (el.value) bits.push(el.value);
    });
    return bits.join(" · ");
  }

  function carrierStepComplete(step) {
    if (step.id === "section-appetite") {
      const names = new Set(
        [...step.querySelectorAll('input[type="radio"]')].map((r) => r.name),
      );
      for (const name of names) {
        if (!step.querySelector('input[name="' + name + '"]:checked')) return false;
      }
      return names.size > 0;
    }
    const fields = [...step.querySelectorAll(".cq-ext-field")].filter((el) =>
      isExtendedFieldVisible(el),
    );
    if (!fields.length) return true;
    return fields.every((el) => {
      if (el.dataset.currency === "true") {
        return Number.isFinite(readCurrencyFieldValue(el));
      }
      return String(el.value || "").trim() !== "";
    });
  }

  function syncCarrierSteps() {
    const steps = [...document.querySelectorAll("#cq-dynamic details.cq-step")];
    let opened = false;
    steps.forEach((step) => {
      const done = carrierStepComplete(step);
      let badge = step.querySelector(".cq-step-values");
      if (!badge) {
        const summary = step.querySelector("summary");
        if (summary) {
          badge = document.createElement("span");
          badge.className = "cq-step-values";
          summary.appendChild(badge);
        }
      }
      if (badge) badge.textContent = done ? stepValueLine(step) : "";
      if (!opened && !done) {
        step.open = true;
        opened = true;
      } else {
        step.open = false;
      }
    });
  }

  function relaxDynamicRequired(host) {
    if (!host) return;
    host.querySelectorAll("input, select, textarea").forEach((el) => {
      if (!el.required) return;
      el.dataset.cqRequired = "1";
      el.removeAttribute("required");
    });
  }

  function placeGuardWcIntent() {
    const wrap = $("guard-wc-intent-wrap");
    const coverage = $("cq-coverage");
    if (!wrap || !coverage) return;
    if (coverage.nextElementSibling !== wrap) {
      coverage.insertAdjacentElement("afterend", wrap);
    }
  }

  function initEmployeeCountField() {
    const sel = $("num_employees");
    if (!sel) return;

    const label =
      document.querySelector('label[for="num_employees"]') ||
      (sel.previousElementSibling?.tagName === "LABEL"
        ? sel.previousElementSibling
        : null);
    if (label) {
      label.textContent = "How many people work here?";
    }

    if (!$("num-employees-hint")) {
      const hint = document.createElement("p");
      hint.id = "num-employees-hint";
      hint.className = "cq-field-hint";
      hint.textContent =
        "Count yourself if you’re on the team. Most owner-operators choose 1.";
      sel.insertAdjacentElement("afterend", hint);
    }

    const solo = sel.querySelector('option[value="1"]');
    if (solo && solo.textContent.trim() === "1") {
      solo.textContent = "1 — just me";
    }

    if (!String(sel.value || "").trim()) {
      sel.value = "1";
    }
  }

  function applyPrefill() {
    const p = new URLSearchParams(location.search);
    const stateHint = p.get("st") || ($("state") && $("state").value) || "CO";
    const map = {
      fn: "first_name",
      ln: "last_name",
      em: "contact_email",
      bn: "insured_name",
      ad: "premise_street",
      ct: "premise_city",
      st: "state",
      zp: "zip",
      ph: "contact_phone",
      phone: "contact_phone",
    };
    let count = 0;
    Object.entries(map).forEach(([param, id]) => {
      let v = prefillValue(param, p.get(param));
      if (!v) return;
      if (param === "em") {
        v = normalizePrefillEmail(v);
        if (!v) return;
      }
      if (param === "zp") {
        v = resolvePrefillZip(v, stateHint);
        if (!v) {
          const ad = p.get("ad");
          if (ad) v = resolvePrefillZip(ad, stateHint);
        }
        if (!v) return;
      }
      const el = $(id);
      if (el) {
        el.value = v;
        el.classList.add("prefilled");
        count++;
      }
    });
    applyAttributionFromQuery(p);
    persistAttributionQuery();
    applyPartnerBrand();
    const io = p.get("io") || p.get("is_owner");
    if (io && $("is_owner") && (io === "yes" || io === "no")) {
      $("is_owner").value = io;
    }
    if (count >= 3 && $("bridge-text")) {
      $("bridge-text").textContent = "We've loaded your info — confirm details and choose coverages.";
    }
    bindZipConfirmUi();
    bindEmailConfirmUi();
  }

  function applyPartnerDemoDefaults() {
    if (!cfg.partnerDemo) return;
    const p = new URLSearchParams(location.search);
    if (p.get("fn") || p.get("em")) return;
    const defaults = {
      first_name: "Alex",
      last_name: "Demo",
      insured_name: "Peak Pilates Denver LLC",
      premise_street: "1234 Blake St",
      premise_city: "Denver",
      state: "CO",
      zip: "80202",
      contact_phone: "3035550100",
    };
    Object.entries(defaults).forEach(([id, value]) => {
      const el = $(id);
      if (el && !String(el.value || "").trim()) {
        el.value = value;
        el.classList.add("prefilled");
      }
    });
  }

  async function loadRegistry() {
    if (registryCache) return registryCache;
    const r = await fetch(API + "/api/coterie/registry/" + SEGMENT);
    registryCache = await r.json();
    return registryCache;
  }

  async function loadBusinessClasses() {
    const sel = $("business_class");
    const p = new URLSearchParams(location.search);
    const bcPrefill = p.get("bc") || p.get("business_class");
    sel.innerHTML = '<option value="" selected disabled>Select…</option>';
    let loaded = false;
    try {
      const j = await loadRegistry();
      const rows = (j.businessClasses || []).filter((c) => !c.prohibited && c.akHash);
      if (rows.length) {
        rows.forEach((c) => {
          const opt = document.createElement("option");
          opt.value = c.key;
          opt.textContent = c.label;
          sel.appendChild(opt);
        });
        loaded = true;
      }
    } catch (err) {
      console.warn("[connectquote] registry load failed", err);
    }
    if (!loaded && FALLBACK_CLASSES[SEGMENT]) {
      FALLBACK_CLASSES[SEGMENT].forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c.key;
        opt.textContent = c.label;
        sel.appendChild(opt);
      });
    }
    if (bcPrefill && [...sel.options].some((o) => o.value === bcPrefill)) {
      sel.value = bcPrefill;
    }
  }

  function isOwnerSelected() {
    return $("is_owner").value === "yes";
  }

  function isOwnerOnlyBlocked() {
    return currentSchema?.ownerOnly && !isOwnerSelected();
  }

  function ownerOnlyNoticeHtml() {
    const label =
      currentSchema?.businessClassLabel || "This business type";
    const email = agentInboxEmail();
    let followUp;
    if (hasLongFormIntake()) {
      followUp =
        'Use our <a href="index.html' +
        (location.search || "") +
        '">full application</a> for employee coverage, or select <strong>Yes</strong> above if you are the owner.';
    } else if (email) {
      followUp =
        'Employees: email <a href="mailto:' +
        escapeHtml(email) +
        "?subject=" +
        encodeURIComponent("Employee insurance quote request") +
        '">' +
        escapeHtml(email) +
        "</a>. Owners: select <strong>Yes</strong> above to continue.";
    } else {
      followUp =
        "Contact us for employee coverage, or select <strong>Yes</strong> above if you are the owner.";
    }
    return (
      '<div class="cq-owner-only-notice" role="alert">' +
      "<strong>Instant quote is for business owners only.</strong> " +
      escapeHtml(label) +
      " requires an owner or operator (sole proprietor, LLC, etc.). " +
      followUp +
      "</div>"
    );
  }

  function selectedBusinessClass() {
    return $("business_class").value;
  }

  async function fetchSchema() {
    const bc = selectedBusinessClass();
    if (!bc) return null;
    const owner = isOwnerSelected();
    const st = ($("state") && $("state").value) || "";
    const r = await fetch(
      API +
        "/api/coterie/intake-schema/" +
        SEGMENT +
        "/" +
        encodeURIComponent(bc) +
        "?is_owner=" +
        (owner ? "true" : "false") +
        (st ? "&state=" + encodeURIComponent(st) : ""),
    );
    const j = await r.json();
    return j.schema || null;
  }

  function bindMonthYearFields() {
    document.querySelectorAll("[data-month-year-field]").forEach((wrap) => {
      if (wrap.dataset.monthYearBound === "1") return;
      wrap.dataset.monthYearBound = "1";
      const hidden = wrap.querySelector('input[type="hidden"]');
      const monthSel = wrap.querySelector("[data-bsm-month]");
      const yearSel = wrap.querySelector("[data-bsm-year]");
      if (!hidden || !monthSel || !yearSel) return;

      function sync() {
        if (monthSel.value && yearSel.value) {
          hidden.value = yearSel.value + "-" + monthSel.value;
          wrap.classList.remove("prefilled");
        } else {
          hidden.value = "";
        }
        syncGuardYearsFromForm();
      }

      monthSel.addEventListener("change", sync);
      yearSel.addEventListener("change", sync);
      sync();
    });
  }

  function bindLocationTypeUi() {
    const loc = document.getElementById("f_location_type");
    if (!loc) return;
    const sync = () => {
      document.querySelectorAll("[data-show-when-location]").forEach((wrap) => {
        const need = wrap.dataset.showWhenLocation;
        const show = need === loc.value;
        wrap.style.display = show ? "" : "none";
        wrap.querySelectorAll(".cq-ext-field").forEach((el) => {
          if (show) el.setAttribute("required", "");
          else {
            el.removeAttribute("required");
            el.value = "";
            el.classList.remove("prefilled");
          }
        });
      });
    };
    if (loc.dataset.locationBound !== "1") {
      loc.dataset.locationBound = "1";
      loc.addEventListener("change", sync);
    }
    sync();
  }

  function coverageChecked(id) {
    const el = document.querySelector('[data-cov-id="' + id + '"]');
    return el ? el.checked : false;
  }

  function selectedInstantCoverages() {
    return [...document.querySelectorAll("[data-cov-id][data-cov-instant='true']")]
      .filter((el) => el.checked)
      .map((el) => el.dataset.covId);
  }

  function selectedExtraCoverages() {
    return [...document.querySelectorAll("[data-cov-id][data-cov-instant='false']")]
      .filter((el) => el.checked)
      .map((el) => el.dataset.covId);
  }

  function isExclusiveCoverageSelection(schema) {
    const instant = schema.coverage?.instant || [];
    if (instant.length <= 1) return false;
    const ids = instant.map((c) => c.id);
    if (cfg.partnerDemo && ids.includes("BOP") && ids.includes("GL")) {
      return true;
    }
    return schema.coverage?.instantSelection === "one";
  }

  function renderCoverageToggles(schema) {
    const instant = schema.coverage?.instant || [];
    const extras = schema.coverage?.extras || [];
    const exclusive = isExclusiveCoverageSelection(schema);
    if (!instant.length && !extras.length) return "";

    let html =
      '<div class="cq-block"><p class="cq-block-title">Coverage options' +
      (exclusive
        ? ' <span class="cq-hint">Choose one — instant quote includes a single product</span>'
        : "") +
      '</p><div class="cov-toggle"' +
      (exclusive ? ' data-cov-exclusive="true"' : "") +
      ">";

    instant.forEach((c) => {
      const on = c.defaultOn !== false;
      const req = c.required && !exclusive ? " data-cov-required='true'" : "";
      const solo = instant.length === 1 && c.required;
      html += '<div class="cov-chip-row">';
      html +=
        '<label class="cov-chip' +
        (on ? " on" : "") +
        (solo ? " solo" : "") +
        '">' +
        '<input type="checkbox" data-cov-id="' +
        c.id +
        '" data-cov-instant="true"' +
        req +
        (on ? " checked" : "") +
        (solo ? " disabled" : "") +
        "/>" +
        "<span>" +
        c.label +
        "</span></label>";
      if (c.help) {
        html +=
          '<button type="button" class="cov-help-btn" data-cov-help-id="' +
          c.id +
          '" aria-label="Learn about ' +
          c.id +
          ' coverage">?</button>';
      }
      html += "</div>";
    });
    html += "</div>";
    if (instant.some((c) => c.help)) {
      html +=
        '<div class="cov-help-blurb" id="cov-help-blurb" hidden role="status"></div>';
    }
    if (extras.length) {
      html += '<div class="cov-toggle cov-toggle-extras">';
    }
    extras.forEach((c) => {
      html +=
        '<label class="cov-chip cov-extra">' +
        '<input type="checkbox" data-cov-id="' +
        c.id +
        '" data-cov-instant="false" data-cov-message="' +
        (c.message || "").replace(/"/g, "&quot;") +
        '"/>' +
        "<span>" +
        c.label +
        " <em>(full application)</em></span></label>";
    });
    if (extras.length) {
      html += "</div>";
    }
    html += "</div>";
    return html;
  }

  function readCurrencyFieldValue(el) {
    if (!el) return NaN;
    const typed = parseCurrencyDigits(el.value);
    if (Number.isFinite(typed)) return typed;
    const suggested = el.dataset.suggested;
    if (suggested) {
      const n = parseCurrencyDigits(suggested);
      if (Number.isFinite(n)) return n;
    }
    return NaN;
  }

  function parseCurrencyDigits(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return NaN;
    return Number(digits);
  }

  function formatCurrencyDigits(raw) {
    const n = parseCurrencyDigits(raw);
    if (!Number.isFinite(n)) return "";
    return n.toLocaleString("en-US");
  }

  function fieldInitialValue(field, pre) {
    if (pre) return pre;
    if (field.legacyYearPrefillParam) {
      const p = new URLSearchParams(location.search);
      const ys = p.get(field.legacyYearPrefillParam);
      if (ys && /^\d{4}$/.test(String(ys))) return ys + "-01";
    }
    if (field.defaultPreselect && field.default) return String(field.default);
    return "";
  }

  function resolveFieldPrefill(field) {
    const p = new URLSearchParams(location.search);
    if (field.prefillParam) {
      const v = p.get(field.prefillParam);
      if (v) return v;
    }
    if (field.legacyYearPrefillParam) {
      const ys = p.get(field.legacyYearPrefillParam);
      if (ys && /^\d{4}$/.test(String(ys))) return ys + "-01";
    }
    return null;
  }

  function wrapConditionalField(field, inner) {
    if (!field.showWhenLocationType) return inner;
    return (
      '<div class="cq-conditional-field" data-show-when-location="' +
      field.showWhenLocationType +
      '" style="display:none">' +
      inner +
      "</div>"
    );
  }

  function renderField(field) {
    const pre = resolveFieldPrefill(field);
    const val = fieldInitialValue(field, pre);
    if (field.type === "select") {
      let opts = "";
      if (!val) {
        opts =
          '<option value="" disabled selected>Select…</option>';
      }
      opts += field.options
        .map(
          (o) =>
            '<option value="' +
            o.value +
            '"' +
            (String(o.value) === String(val) ? " selected" : "") +
            ">" +
            o.label +
            "</option>",
        )
        .join("");
      const prefilled = pre ? ' class="cq-ext-field prefilled"' : ' class="cq-ext-field"';
      return wrapConditionalField(
        field,
        '<label for="f_' +
          field.name +
          '">' +
          field.label +
          '</label><select name="' +
          field.name +
          '" id="f_' +
          field.name +
          '"' +
          prefilled +
          ' data-section="' +
          field.section +
          '" required>' +
          opts +
          "</select>",
      );
    }
    if (field.type === "month") {
      let yearVal = "";
      let monthVal = "";
      if (val && /^\d{4}-\d{2}$/.test(String(val))) {
        const parts = String(val).split("-");
        yearVal = parts[0];
        monthVal = parts[1];
      }
      let monthOpts =
        '<option value="" disabled' + (!monthVal ? " selected" : "") + ">Select month…</option>";
      MONTH_LABELS.forEach(([v, label]) => {
        monthOpts +=
          '<option value="' +
          v +
          '"' +
          (v === monthVal ? " selected" : "") +
          ">" +
          label +
          "</option>";
      });
      const nowYear = new Date().getFullYear();
      let yearOpts =
        '<option value="" disabled' + (!yearVal ? " selected" : "") + ">Select year…</option>";
      for (let y = nowYear; y >= 1980; y--) {
        yearOpts +=
          '<option value="' +
          y +
          '"' +
          (String(y) === yearVal ? " selected" : "") +
          ">" +
          y +
          "</option>";
      }
      const prefilled = pre ? " prefilled" : "";
      return wrapConditionalField(
        field,
        '<label for="f_' +
          field.name +
          '_month">' +
          field.label +
          '</label><div class="cq-month-year' +
          prefilled +
          '" data-month-year-field data-field="' +
          field.name +
          '"><input type="hidden" name="' +
          field.name +
          '" id="f_' +
          field.name +
          '" value="' +
          (val || "") +
          '" data-section="' +
          field.section +
          '"/><select id="f_' +
          field.name +
          '_month" data-bsm-month class="cq-ext-field" aria-label="Month business started" required>' +
          monthOpts +
          '</select><select id="f_' +
          field.name +
          '_year" data-bsm-year class="cq-ext-field" aria-label="Year business started" required>' +
          yearOpts +
          "</select></div>",
      );
    }
    if (field.type === "date") {
      const dv = pre || "";
      const prefilled = pre ? ' class="cq-ext-field prefilled"' : ' class="cq-ext-field"';
      return (
        '<label for="f_' +
        field.name +
        '">' +
        field.label +
        '</label><input type="date" name="' +
        field.name +
        '" id="f_' +
        field.name +
        '"' +
        prefilled +
        ' data-section="' +
        field.section +
        '" value="' +
        dv +
        '" required/>'
      );
    }
    if (field.type === "number" && field.format === "currency") {
      const isSuggestedPrefill = Boolean(pre);
      const raw = isSuggestedPrefill ? "" : val || "";
      const display = raw ? formatCurrencyDigits(raw) : "";
      const prefilled =
        !isSuggestedPrefill && (pre || (field.defaultPreselect && field.default))
          ? " prefilled"
          : "";
      const suggestedAttr = isSuggestedPrefill
        ? ' data-suggested="' +
          String(parseCurrencyDigits(pre)).replace(/"/g, "") +
          '"'
        : "";
      const placeholder =
        isSuggestedPrefill && pre
          ? formatCurrencyDigits(pre)
          : field.placeholder || "0";
      const placeholderAttr =
        ' placeholder="' + String(placeholder).replace(/"/g, "&quot;") + '"';
      const minAttr =
        field.min != null ? ' data-min="' + String(field.min) + '"' : "";
      const maxAttr =
        field.max != null ? ' data-max="' + String(field.max) + '"' : "";
      return wrapConditionalField(
        field,
        '<label for="f_' +
          field.name +
          '">' +
          field.label +
          '</label><div class="cq-money-wrap"><span class="cq-money-prefix" aria-hidden="true">$</span><input type="text" name="' +
          field.name +
          '" id="f_' +
          field.name +
          '" class="cq-ext-field cq-currency-input' +
          prefilled +
          '" data-currency="true"' +
          suggestedAttr +
          minAttr +
          maxAttr +
          placeholderAttr +
          ' inputmode="numeric" autocomplete="off" data-section="' +
          field.section +
          '" value="' +
          display +
          '" required/></div>',
      );
    }
    if (field.type === "number") {
      const dv = val || "";
      const prefilled = pre ? ' class="cq-ext-field prefilled"' : ' class="cq-ext-field"';
      const min =
        field.min != null ? ' min="' + String(field.min) + '"' : "";
      const max =
        field.max != null ? ' max="' + String(field.max) + '"' : "";
      const step =
        field.step != null ? ' step="' + String(field.step) + '"' : ' step="1"';
      const placeholder = field.placeholder
        ? ' placeholder="' + String(field.placeholder).replace(/"/g, "&quot;") + '"'
        : "";
      return (
        '<label for="f_' +
        field.name +
        '">' +
        field.label +
        '</label><input type="number" name="' +
        field.name +
        '" id="f_' +
        field.name +
        '"' +
        prefilled +
        min +
        max +
        step +
        placeholder +
        ' inputmode="numeric" data-section="' +
        field.section +
        '" value="' +
        dv +
        '" required/>'
      );
    }
    return "";
  }

  function isExtendedFieldVisible(el) {
    const conditional = el.closest(".cq-conditional-field");
    if (conditional && conditional.style.display === "none") return false;
    const section = el.closest(".cq-section");
    if (section && section.style.display === "none") return false;
    return true;
  }

  function validateExtendedFields() {
    const missing = [];
    document.querySelectorAll(".cq-ext-field").forEach((el) => {
      if (!isExtendedFieldVisible(el)) return;
      const label = el.id
        ? document.querySelector('label[for="' + el.id + '"]')
        : null;
      const labelText = label ? label.textContent : el.name;
      if (el.dataset.currency === "true") {
        const n = readCurrencyFieldValue(el);
        const min = el.dataset.min ? Number(el.dataset.min) : null;
        const max = el.dataset.max ? Number(el.dataset.max) : null;
        if (!Number.isFinite(n) || (min != null && n < min)) {
          missing.push(labelText);
        } else if (max != null && n > max) {
          missing.push(labelText + " (max $" + max.toLocaleString("en-US") + ")");
        }
        return;
      }
      if (!el.value) {
        missing.push(labelText);
        return;
      }
      if (el.type === "number") {
        const n = Number(el.value);
        const min = el.min ? Number(el.min) : null;
        if (!Number.isFinite(n) || (min != null && n < min)) {
          missing.push(labelText);
        }
      }
    });
    if (missing.length) {
      showErr("Please complete: " + missing.join(", ") + ".");
      return false;
    }
    return true;
  }

  function renderAppetiteKnockouts(schema) {
    const items = schema?.appetiteKnockouts || [];
    if (!items.length) return "";
    let html =
      '<details class="cq-section cq-step" id="section-appetite"><summary>Eligibility <span class="cq-hint">Instant quote — business owners only</span></summary><div class="cq-section-body">';
    html +=
      '<p class="cq-using">Using these unless you change them.</p><p class="cq-knockout-intro">Answer <strong>Yes</strong> or <strong>No</strong> for each. If any activity applies, we will route you to our full application.</p>';
    items.forEach((item) => {
      const name = "knockout_" + item.id;
      html +=
        '<fieldset class="cq-knockout" data-knockout-id="' +
        item.id +
        '"><legend>' +
        item.question +
        '</legend><label><input type="radio" name="' +
        name +
        '" value="no" required checked> No</label> <label><input type="radio" name="' +
        name +
        '" value="yes"> Yes</label></fieldset>';
    });
    html += "</div></details>";
    return html;
  }

  function appetiteKnockoutFailed() {
    const items = currentSchema?.appetiteKnockouts || [];
    for (const item of items) {
      const picked = document.querySelector(
        'input[name="knockout_' + item.id + '"]:checked',
      );
      if (picked && picked.value === "yes") {
        return item;
      }
    }
    return null;
  }

  function validateAppetiteKnockouts() {
    const failed = appetiteKnockoutFailed();
    if (!failed) return true;
    redirectTraditional(
      "This activity needs our full application — redirecting…",
      "coterie_exclusion_" + failed.id,
    );
    return false;
  }

  function renderStep(id, summary, body, { using = false } = {}) {
    return (
      '<details class="cq-section cq-step" id="' +
      id +
      '"><summary>' +
      summary +
      '</summary><div class="cq-section-body">' +
      (using
        ? '<p class="cq-using">Using these unless you change them.</p>'
        : "") +
      body +
      "</div></details>"
    );
  }

  function renderSections(schema) {
    let html = renderAppetiteKnockouts(schema);

    if (schema.sections?.rating) {
      let body = "";
      schema.fields
        .filter((f) => f.section === "rating")
        .forEach((f) => {
          body += renderField(f);
        });
      html += renderStep(
        "section-rating",
        'Business rating details <span class="cq-hint">Revenue, payroll &amp; month started — required for your quote</span>',
        body,
      );
    }

    if (schema.sections?.bop) {
      let body = "";
      schema.fields
        .filter((f) => f.section === "bop")
        .forEach((f) => {
          body += renderField(f);
        });
      html += renderStep("section-bop", "Property coverage (BOP)", body, {
        using: true,
      });
    }

    if (schema.sections?.gl) {
      let body = "";
      schema.fields
        .filter((f) => f.section === "gl")
        .forEach((f) => {
          body += renderField(f);
        });
      html += renderStep("section-gl", "General liability limits", body, {
        using: true,
      });
    }

    let policy = "";
    schema.fields
      .filter((f) => f.section === "policy")
      .forEach((f) => {
        policy += renderField(f);
      });
    html += renderStep("section-policy", "Policy timing", policy);

    return html;
  }

  async function refreshDynamicForm() {
    const host = $("cq-dynamic");
    if (!host) return;
    const bc = selectedBusinessClass();
    if (!bc || !$("is_owner").value) {
      host.innerHTML =
        '<p class="cq-placeholder">Select business type and ownership to see coverage options.</p>';
      currentSchema = null;
      return;
    }
    currentSchema = await fetchSchema();
    if (!currentSchema) {
      host.innerHTML = "";
      const coverage = $("cq-coverage");
      if (coverage) coverage.innerHTML = "";
      return;
    }
    if (isOwnerOnlyBlocked()) {
      cqAnalytics.disqualified("not_owner");
      host.innerHTML = ownerOnlyNoticeHtml();
      const coverage = $("cq-coverage");
      if (coverage) coverage.innerHTML = "";
      return;
    }
    let coverage = $("cq-coverage");
    if (!coverage) {
      coverage = document.createElement("div");
      coverage.id = "cq-coverage";
      host.parentNode.insertBefore(coverage, host);
    }
    coverage.innerHTML = renderCoverageToggles(currentSchema);
    host.innerHTML = renderSections(currentSchema);
    relaxDynamicRequired(host);
    syncCarrierSteps();
    if (!host.dataset.cqStepsBound) {
      host.dataset.cqStepsBound = "1";
      host.addEventListener("change", syncCarrierSteps);
    }
    placeGuardWcIntent();
    bindCoverageUi();
    wireCqCoverageStepOnce();
    bindCurrencyInputs();
    bindMonthYearFields();
    bindLocationTypeUi();
    applyCoveragePrefill();
    syncGuardYearsFromForm();
  }

  function applyCoveragePrefill() {
    const p = new URLSearchParams(location.search);
    const exclusive = document.querySelector('[data-cov-exclusive="true"]');
    if (p.get("cov_bop") === "1") {
      const el = document.querySelector('[data-cov-id="BOP"]');
      if (el && !el.disabled) el.checked = true;
    }
    if (p.get("cov_gl") === "1") {
      const el = document.querySelector('[data-cov-id="GL"]');
      if (el && !el.disabled) {
        if (exclusive && coverageChecked("BOP")) {
          const bop = document.querySelector('[data-cov-id="BOP"]');
          if (bop) bop.checked = false;
        }
        el.checked = true;
      }
    }
    syncCovChips();
    updateSectionVisibility();
  }

  function syncCovChips() {
    document.querySelectorAll(".cov-chip").forEach((chip) => {
      const input = chip.querySelector("input");
      if (!input || input.disabled) return;
      chip.classList.toggle("on", input.checked);
    });
  }

  function updateSectionVisibility() {
    const bop = $("section-bop");
    const gl = $("section-gl");
    const rating = $("section-rating");
    const bopToggle = document.querySelector('[data-cov-id="BOP"]');
    const glToggle = document.querySelector('[data-cov-id="GL"]');
    const bopOn = !bopToggle || coverageChecked("BOP");
    const glOn = !glToggle || coverageChecked("GL");
    if (rating) rating.style.display = bopOn || glOn ? "" : "none";
    if (bop) bop.style.display = bopOn ? "" : "none";
    if (gl) gl.style.display = glOn ? "" : "none";
  }

  function bindCoverageUi() {
    const exclusive = document.querySelector('[data-cov-exclusive="true"]');
    const helpTexts = {};
    if (currentSchema?.coverage?.instant) {
      currentSchema.coverage.instant.forEach((c) => {
        if (c.help) helpTexts[c.id] = c.help;
      });
    }

    document.querySelectorAll("[data-cov-id]").forEach((input) => {
      input.addEventListener("change", () => {
        if (exclusive && input.dataset.covInstant === "true") {
          if (input.checked) {
            document
              .querySelectorAll('[data-cov-id][data-cov-instant="true"]')
              .forEach((other) => {
                if (other !== input) other.checked = false;
              });
          } else {
            const anyChecked = [
              ...document.querySelectorAll('[data-cov-id][data-cov-instant="true"]'),
            ].some((el) => el.checked);
            if (!anyChecked) input.checked = true;
          }
        } else if (input.dataset.covRequired === "true" && !input.checked) {
          input.checked = true;
        }
        syncCovChips();
        updateSectionVisibility();
        syncCarrierSteps();
      });
    });

    document.querySelectorAll(".cov-help-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = btn.dataset.covHelpId;
        const blurb = $("cov-help-blurb");
        const text = helpTexts[id] || "";
        if (!blurb || !text) return;
        const open = blurb.dataset.active === id && !blurb.hidden;
        document.querySelectorAll(".cov-help-btn").forEach((b) => {
          b.setAttribute("aria-expanded", "false");
        });
        if (open) {
          blurb.hidden = true;
          blurb.dataset.active = "";
          blurb.textContent = "";
        } else {
          blurb.textContent = text;
          blurb.hidden = false;
          blurb.dataset.active = id;
          btn.setAttribute("aria-expanded", "true");
        }
      });
    });

    syncCovChips();
    updateSectionVisibility();
  }

  function bindCurrencyInputs() {
    document.querySelectorAll("[data-currency='true']").forEach((el) => {
      if (el.dataset.currencyBound === "1") return;
      el.dataset.currencyBound = "1";
      el.addEventListener("focus", () => {
        el.classList.remove("prefilled");
        window.setTimeout(() => {
          try {
            el.select();
          } catch (_) {
            /* iOS may ignore select on focus */
          }
        }, 0);
      });
      el.addEventListener("input", () => {
        el.classList.remove("prefilled");
        delete el.dataset.suggested;
        const formatted = formatCurrencyDigits(el.value);
        el.value = formatted;
      });
      el.addEventListener("blur", () => {
        if (!String(el.value || "").trim() && el.dataset.suggested) {
          return;
        }
        el.value = formatCurrencyDigits(el.value);
      });
    });
  }

  function formPayload() {
    const fd = new FormData($("cq-form"));
    const o = {};
    fd.forEach((v, k) => {
      o[k] = v;
    });
    ["gross_annual_sales", "annual_payroll", "building_limit", "bpp_limit"].forEach((key) => {
      const el =
        document.getElementById("f_" + key) ||
        document.querySelector('[name="' + key + '"]');
      let n = NaN;
      if (el && el.dataset.currency === "true") {
        n = readCurrencyFieldValue(el);
      } else if (o[key] != null && o[key] !== "") {
        n = parseCurrencyDigits(o[key]);
      }
      if (Number.isFinite(n)) o[key] = String(n);
    });
    o.is_owner = isOwnerSelected();
    o.application_types = selectedInstantCoverages();
    o.extra_coverages = selectedExtraCoverages();
    if (o.contact_phone) {
      o.contact_phone = normalizeUsPhone(o.contact_phone) || String(o.contact_phone).replace(/\D+/g, "");
    }
    if ($("cq-add-loc2") && $("cq-add-loc2").checked) {
      o.add_location2 = "yes";
    } else {
      o.add_location2 = "no";
      o.location2_street = "";
      o.location2_city = "";
      o.location2_state = "";
      o.location2_zip = "";
    }
    const fn = $("first_name");
    const ln = $("last_name");
    if (fn) o.first_name = String(fn.value || "").trim();
    if (ln) o.last_name = String(ln.value || "").trim();
    return o;
  }

  /** Match guardService.yearsInBusinessFromForm — month started → full years. */
  function yearsInBusinessFromForm(form) {
    const explicit = form.years_in_business || form.num_yrs_in_business;
    if (explicit != null && explicit !== "") {
      const n = Number(explicit);
      if (Number.isFinite(n) && n >= 0) return Math.max(1, Math.round(n));
    }
    const yearEl =
      document.getElementById("f_business_start_month_year") ||
      document.querySelector("[data-bsm-year]");
    if (yearEl && yearEl.value) {
      const startYear = Number(yearEl.value);
      if (Number.isFinite(startYear) && startYear >= 1900) {
        const now = new Date().getFullYear();
        return Math.max(1, now - startYear);
      }
    }
    const start =
      form.business_start_month ||
      form.businessStartDate ||
      form.business_start_year ||
      "";
    const yearMatch = String(start).match(/^(19|20)\d{2}/);
    if (yearMatch) {
      const startYear = Number(yearMatch[0]);
      const now = new Date().getFullYear();
      return Math.max(1, now - startYear);
    }
    return null;
  }

  function syncGuardYearsFromForm() {
    const el = $("guard-years");
    if (!el || el.dataset.userEdited === "1") return;
    const yrs = yearsInBusinessFromForm(formPayload());
    if (yrs != null) el.value = String(yrs);
  }

  function wireGuardYearsField() {
    const el = $("guard-years");
    if (!el || el.dataset.guardYearsBound === "1") return;
    el.dataset.guardYearsBound = "1";
    el.addEventListener("input", () => {
      el.dataset.userEdited = "1";
      syncGuardEmrVisibility();
    });
    syncGuardEmrVisibility();
  }

  function isNewVentureYears(years) {
    const n = Number(years);
    return Number.isFinite(n) && n >= 0 && n < 3;
  }

  function syncGuardEmrVisibility() {
    const wrap = $("guard-emr-wrap");
    const yearsEl = $("guard-years");
    if (!wrap || !yearsEl) return;
    wrap.hidden = isNewVentureYears(yearsEl.value);
    if (wrap.hidden) {
      const emr = $("guard-emr");
      if (emr) emr.value = "";
    }
  }

  function guardExperienceModValue() {
    const years = Number($("guard-years") && $("guard-years").value);
    if (isNewVentureYears(years)) return undefined;
    const el = $("guard-emr");
    const raw = el && String(el.value || "").trim();
    return raw || undefined;
  }

  function guardYearsEmrFieldsHtml() {
    return (
      '<div class="row">' +
      "<div><label>Legal entity</label>" +
      '<select id="guard-legal">' +
      '<option value="LL">LLC</option>' +
      '<option value="SolePrp">Sole proprietor</option>' +
      '<option value="CP">Corporation</option>' +
      '<option value="SS">S Corp</option>' +
      "</select></div>" +
      "<div><label>Years in business</label>" +
      '<input id="guard-years" type="number" min="0" max="80" value="3"/></div>' +
      "</div>" +
      '<div id="guard-emr-wrap">' +
      '<label>Experience mod <span class="guard-optional">(optional)</span></label>' +
      '<input id="guard-emr" type="number" min="0.50" max="3" step="0.01" placeholder="Leave blank if unknown"/>' +
      '<p class="guard-field-hint">Most owners do not know this. Leave blank and we send 1.00. 0–2 years always uses 1.00.</p>' +
      "</div>"
    );
  }

  function mountGuardCapitaButton(host, capita) {
    if (!host) return;
    let el = host.querySelector(".guard-capita-btn");
    if (!capita || !capita.payUrl) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("a");
      el.className = "guard-capita-btn";
      el.target = "_blank";
      el.rel = "noopener noreferrer";
      host.appendChild(el);
    }
    el.href = capita.payUrl;
    el.textContent = "Pay with GUARD / Capita";
  }

  function popupGuardKickout(message) {
    const text =
      message ||
      "Based on the information given, an agent will follow up to finalize the quote.";
    try {
      window.alert(text);
    } catch (_) {}
  }

  function validateEmailForQuote() {
    const emailEl = $("contact_email");
    if (!emailEl) return true;
    const raw = String(emailEl.value || "").trim();
    if (!raw) {
      syncEmailConfirmUi();
      emailEl.classList.add("prefill-needs-confirm");
      showErr("Email is required — we'll send your quote details here.");
      emailEl.focus();
      return false;
    }
    const check = validateOutreachEmail(raw);
    if (!check.ok) {
      showErr("Please enter a valid email address.");
      emailEl.classList.add("prefill-needs-confirm");
      emailEl.focus();
      return false;
    }
    emailEl.value = raw.toLowerCase();
    return true;
  }

  function validateZipForQuote() {
    const zipEl = $("zip");
    if (!zipEl) return true;
    const raw = String(zipEl.value || "").trim();
    if (!raw) {
      syncZipConfirmUi();
      zipEl.classList.add("prefill-needs-confirm");
      showErr("ZIP code is required for an accurate quote in your area.");
      zipEl.focus();
      return false;
    }
    const st = ($("state") && $("state").value) || "CO";
    const z = normalizeZipDigits(raw);
    if (!z || !isPlausibleUsZip(z, st)) {
      showErr("Please enter a valid ZIP code for your state.");
      zipEl.classList.add("prefill-needs-confirm");
      zipEl.focus();
      return false;
    }
    if (z !== raw) zipEl.value = z;
    return true;
  }

  function validateBeforeBind() {
    const fn = String($("first_name")?.value || "").trim();
    const ln = String($("last_name")?.value || "").trim();
    if (!fn || !ln) {
      showErr("Please enter your first and last name before binding.");
      if (!fn) $("first_name")?.focus();
      else $("last_name")?.focus();
      return false;
    }
    return true;
  }

  function validateBeforeQuote() {
    if (isOwnerOnlyBlocked()) {
      cqAnalytics.disqualified("not_owner");
      const email = agentInboxEmail();
      showErr(
        hasLongFormIntake()
          ? "Instant quotes are for owners only. Select Yes above if you own the business, or use our full application for employee coverage."
          : "Instant quotes are for owners only. Select Yes above if you own the business" +
            (email ? ", or email " + email + " for employee coverage." : "."),
      );
      return false;
    }
    const extras = selectedExtraCoverages();
    if (extras.includes("PL")) {
      redirectTraditional(
        "Professional liability requires our full application — redirecting…",
        "professional_liability",
      );
      return false;
    }
    const types = selectedInstantCoverages();
    if (!types.length) {
      showErr("Select at least one coverage option to continue.");
      return false;
    }
    if (!validateExtendedFields()) return false;
    if (!validateAppetiteKnockouts()) return false;
    const phone = $("contact_phone");
    if (phone && !String(phone.value || "").trim()) {
      showErr("Phone number is required.");
      return false;
    }
    if (!validateEmailForQuote()) return false;
    if (!validateZipForQuote()) return false;
    return true;
  }

  function selectedPaymentPlan() {
    return ($("payment_plan") && $("payment_plan").value) || "Annual";
  }

  function setPaymentPlan(plan) {
    if ($("payment_plan")) $("payment_plan").value = plan;
    document.querySelectorAll("[data-plan]").forEach((el) => {
      el.classList.toggle("selected", el.dataset.plan === plan);
    });
    updatePremiumSummary();
    updatePayButtonLabel();
  }

  function updatePayButtonLabel() {
    const q = session.quote;
    const btn = $("pay-btn");
    if (!q || !btn) return;
    const plan = selectedPaymentPlan();
    const yr = Number(q.premium || q.totalYearlyOwed || 0);
    const mo = Number(q.monthlyOwed || q.monthlyPremium || 0);
    if (plan === "Monthly" && mo) {
      btn.textContent = "Pay $" + mo.toFixed(2) + "/mo & bind coverage";
    } else if (yr) {
      btn.textContent = "Pay $" + yr.toLocaleString() + " & bind coverage";
    } else {
      btn.textContent = "Pay & bind coverage";
    }
  }

  function renderPaymentPlanPicker() {
    const q = session.quote;
    const host = $("payment-plan-picker");
    if (!q || !host) return;

    const yr = Number(q.premium || q.totalYearlyOwed || 0);
    const mo = Number(q.monthlyOwed || q.monthlyPremium || 0);
    const hasMonthly = mo > 0;

    let html =
      '<button type="button" class="plan-card" data-plan="Annual">' +
      '<span class="plan-name">Pay annually</span>' +
      '<span class="plan-price">' +
      (yr ? "$" + yr.toLocaleString() : "—") +
      "</span>" +
      '<span class="plan-period">per year</span>' +
      '<span class="plan-note">One payment for the full policy year · simplest option</span>' +
      "</button>";

    if (hasMonthly) {
      html +=
        '<button type="button" class="plan-card" data-plan="Monthly">' +
        '<span class="plan-name">Pay monthly</span>' +
        '<span class="plan-price">$' +
        mo.toFixed(2) +
        "</span>" +
        '<span class="plan-period">per month</span>' +
        '<span class="plan-note">About $' +
        yr.toLocaleString() +
        "/yr total · billed monthly</span>" +
        "</button>";
    }

    host.innerHTML = html;
    host.querySelectorAll("[data-plan]").forEach((btn) => {
      btn.addEventListener("click", () => setPaymentPlan(btn.dataset.plan));
    });
    setPaymentPlan(hasMonthly ? selectedPaymentPlan() : "Annual");
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function exclusionLabel(item) {
    if (item == null || item === "") return "";
    if (typeof item === "string") return item;
    return (
      item.label ||
      item.name ||
      item.description ||
      item.text ||
      item.title ||
      JSON.stringify(item)
    );
  }

  function renderCoterieExclusions(exclusions) {
    let host = $("coterie-exclusions");
    if (!host) {
      host = document.createElement("div");
      host.id = "coterie-exclusions";
      host.className = "coterie-exclusions";
      const anchor = $("premium-detail");
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(host, anchor.nextSibling);
      }
    }

    const list = (Array.isArray(exclusions) ? exclusions : [])
      .map(exclusionLabel)
      .filter(Boolean);
    if (!list.length) {
      host.style.display = "none";
      host.innerHTML = "";
      return;
    }

    host.style.display = "block";
    host.innerHTML =
      '<p class="coterie-exclusions-title"><strong>Excluded operations</strong> — informational; you can still bind and pay below.</p>' +
      "<ul>" +
      list.map((line) => "<li>" + escapeHtml(line) + "</li>").join("") +
      "</ul>";
  }

  function updatePremiumSummary() {
    const q = session.quote;
    if (!q) return;
    const plan = selectedPaymentPlan();
    const yr = Number(q.premium || q.totalYearlyOwed || 0);
    const mo = Number(q.monthlyOwed || q.monthlyPremium || 0);
    if (plan === "Monthly" && mo) {
      $("premium-display").textContent = "$" + mo.toFixed(2) + " / mo";
      $("premium-detail").textContent =
        "About $" +
        yr.toLocaleString() +
        "/yr total · " +
        quoteMetaSuffix(q);
    } else {
      $("premium-display").textContent = yr ? "$" + yr.toLocaleString() + " / yr" : "—";
      $("premium-detail").textContent =
        (mo ? "Or $" + mo.toFixed(2) + "/mo available · " : "") + quoteMetaSuffix(q);
    }
  }

  function updatePremiumDisplay() {
    renderPaymentPlanPicker();
    updatePremiumSummary();
    renderCoterieExclusions(session.exclusions);
    updatePayButtonLabel();
  }

  function newPlacesSessionToken() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function injectSecondLocationFields() {
    if ($("cq-loc2-wrap") || !$("zip")) return;
    const zipRow = $("zip").closest(".row") || $("zip").parentNode;
    const wrap = document.createElement("div");
    wrap.id = "cq-loc2-wrap";
    wrap.innerHTML =
      '<label class="cq-check-row"><input type="checkbox" id="cq-add-loc2" name="add_location2" value="yes"/> Add a second location</label>' +
      '<div id="cq-loc2-fields" hidden>' +
      "<label>Second location street</label>" +
      '<div class="cq-places-wrap"><input name="location2_street" id="location2_street" autocomplete="off"/></div>' +
      '<div class="row">' +
      "<div><label>City</label>" +
      '<input name="location2_city" id="location2_city"/></div>' +
      "<div><label>State</label>" +
      '<input name="location2_state" id="location2_state" maxlength="2"/></div>' +
      "</div>" +
      "<label>ZIP</label>" +
      '<input name="location2_zip" id="location2_zip" inputmode="numeric"/>' +
      "</div>";
    zipRow.insertAdjacentElement("afterend", wrap);
    const box = $("cq-add-loc2");
    const fields = $("cq-loc2-fields");
    if (box && fields) {
      box.addEventListener("change", () => {
        fields.hidden = !box.checked;
        if (box.checked && $("location2_state") && $("state") && !$("location2_state").value) {
          $("location2_state").value = $("state").value || "CO";
        }
      });
    }
  }

  function wrapStreetForPlaces(input) {
    if (!input || input.closest(".cq-places-wrap")) return input.parentNode;
    const wrap = document.createElement("div");
    wrap.className = "cq-places-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.setAttribute("autocomplete", "off");
    return wrap;
  }

  function wireAddressAutocomplete(streetId, cityId, stateId, zipId) {
    const street = $(streetId);
    if (!street || street.dataset.placesWired === "1") return;
    street.dataset.placesWired = "1";
    const wrap = wrapStreetForPlaces(street);
    const list = document.createElement("div");
    list.className = "cq-places-list";
    list.hidden = true;
    wrap.appendChild(list);

    let timer = null;
    let sessionToken = newPlacesSessionToken();
    let seq = 0;

    function hideList() {
      list.hidden = true;
      list.innerHTML = "";
    }

    async function pick(placeId) {
      hideList();
      try {
        const res = await fetch(API + "/api/places/details", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ placeId, sessionToken }),
        });
        const data = await res.json();
        sessionToken = newPlacesSessionToken();
        if (!data.ok || !data.address) {
          throw new Error(data.message || "Could not use that address.");
        }
        const a = data.address;
        street.value = a.street || street.value;
        if ($(cityId)) $(cityId).value = a.city || "";
        if ($(stateId)) $(stateId).value = a.state || "";
        if ($(zipId)) $(zipId).value = a.zip || "";
        [street, $(cityId), $(stateId), $(zipId)].forEach((el) => {
          if (el) el.classList.remove("prefilled");
        });
      } catch (err) {
        list.hidden = false;
        list.innerHTML =
          '<div class="cq-places-err">' +
          (err.message || "Address lookup failed.") +
          "</div>";
      }
    }

    street.addEventListener("input", () => {
      const q = String(street.value || "").trim();
      window.clearTimeout(timer);
      if (q.length < 3) {
        hideList();
        return;
      }
      const mySeq = ++seq;
      timer = window.setTimeout(async () => {
        try {
          const res = await fetch(API + "/api/places/autocomplete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ input: q, sessionToken }),
          });
          const data = await res.json();
          if (mySeq !== seq) return;
          const suggestions = data.ok ? data.suggestions || [] : [];
          if (!suggestions.length) {
            hideList();
            return;
          }
          list.innerHTML = "";
          suggestions.forEach((s) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "cq-places-item";
            btn.textContent = s.text;
            btn.addEventListener("mousedown", (ev) => {
              ev.preventDefault();
              pick(s.placeId);
            });
            list.appendChild(btn);
          });
          list.hidden = false;
        } catch (_) {
          if (mySeq === seq) hideList();
        }
      }, 280);
    });

    street.addEventListener("blur", () => {
      window.setTimeout(hideList, 180);
    });
  }

  async function setupAddressLookup() {
    injectSecondLocationFields();
    try {
      const r = await fetch(API + "/api/places/config");
      const cfg = await r.json();
      if (!cfg || !cfg.enabled) return;
    } catch (_) {
      return;
    }
    wireAddressAutocomplete("premise_street", "premise_city", "state", "zip");
    wireAddressAutocomplete(
      "location2_street",
      "location2_city",
      "location2_state",
      "location2_zip",
    );
  }

  async function loadConfig() {
    const r = await fetch(API + "/api/coterie/config");
    const j = await r.json();
    demoEnabled = !!j.demoFinalizeEnabled;
    paymentBindReady = !!j.paymentBindReady;
    if (j.stripePublishableKey && window.Stripe && paymentBindReady) {
      stripe = Stripe(j.stripePublishableKey);
      cardElement = stripe.elements().create("card");
      cardElement.mount("#card-element");
    }
    if (demoEnabled) {
      const demoBtn = $("demo-btn");
      if (demoBtn) {
        demoBtn.style.display = "block";
        demoBtn.textContent = isPartnerDemo()
          ? "Complete bind — demo (no charge)"
          : paymentBindReady
            ? "Skip payment — demo only"
            : "Complete bind — demo (no charge)";
      }
      if (!paymentBindReady) {
        applyInterimDemoPaymentUi();
      }
    }
    onConfigReady();
    applyPaymentSectionLabels();
  }

  function applyInterimDemoPaymentUi() {
    const noticeId = "interim-demo-notice";
    const paySection = $("payment-section");
    if (paySection && !document.getElementById(noticeId)) {
      const el = document.createElement("p");
      el.id = noticeId;
      el.className = "interim-demo-notice";
      el.textContent =
        "Live card payment is coming soon. Use the button below to finish and open CID Connect — no charge.";
      paySection.insertBefore(el, paySection.firstChild);
    }
    const cardHost = document.getElementById("card-element");
    if (cardHost) {
      cardHost.style.display = "none";
      const cardLabel = cardHost.previousElementSibling;
      if (cardLabel && cardLabel.tagName === "LABEL") {
        cardLabel.style.display = "none";
      }
    }
    const payBtn = $("pay-btn");
    if (payBtn) payBtn.style.display = "none";
    const demoBtn = $("demo-btn");
    if (demoBtn) {
      demoBtn.style.display = "block";
      demoBtn.textContent = isPartnerDemo()
        ? "Complete bind — demo (no charge)"
        : paymentBindReady
          ? "Skip payment — demo only"
          : "Complete bind — demo (no charge)";
    }
    applyPaymentSectionLabels();
  }

  async function callDemoFinalize() {
    const res = await fetch(API + "/api/coterie/demo-finalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submission_public_id: session.submission_public_id,
        quote_id: session.quote_id,
      }),
    });
    const data = await res.json();
    if (!data.ok) {
      throw new Error(data.message || data.error || "Demo finalize failed");
    }
    return data;
  }

  function guardWcStatus(box, kind, text) {
    let el = box.querySelector(".guard-wc-status");
    if (!el) {
      el = document.createElement("p");
      el.className = "guard-wc-status";
      box.appendChild(el);
    }
    el.className = "guard-wc-status" + (kind ? " " + kind : "");
    el.textContent = text || "";
    el.style.display = text ? "block" : "none";
  }

  function formatFeinValue(s) {
    const d = String(s || "").replace(/\D/g, "").slice(0, 9);
    if (d.length <= 2) return d;
    return d.slice(0, 2) + "-" + d.slice(2);
  }

  function feinValueError(s) {
    const d = String(s || "").replace(/\D/g, "");
    if (!d.length) return "Enter the 9-digit FEIN.";
    if (d.length !== 9) return "FEIN must be 9 digits (xx-xxxxxxx).";
    return null;
  }

  function wireGuardFeinInput() {
    const el = $("guard-fein");
    if (!el || el.dataset.wired === "1") return;
    el.dataset.wired = "1";
    el.addEventListener("input", () => {
      el.value = formatFeinValue(el.value);
    });
  }

  function toggleGuardOfficerPayroll() {
    const wrap = $("guard-officer-wrap");
    const owner = $("guard-owner");
    if (!wrap || !owner) return;
    wrap.hidden = owner.value !== "yes";
  }

  function guardBrandHtml(policyNumber) {
    return (
      '<p class="guard-brand">GUARD</p>' +
      (policyNumber
        ? '<p class="guard-policy-code">Policy ' + policyNumber + "</p>"
        : "")
    );
  }

  function ensureGuardWcReadyHero(box) {
    let el = box.querySelector("#guard-wc-ready");
    if (el) return el;
    el = document.createElement("div");
    el.id = "guard-wc-ready";
    el.className = "guard-wc-ready";
    el.hidden = true;
    el.innerHTML =
      '<p class="guard-brand">GUARD</p>' +
      '<p class="guard-policy-code" id="guard-wc-ready-policy" hidden></p>' +
      '<p class="guard-wc-ready-kicker">Your <span class="guard-wc-em">Workers\u2019 Comp</span> quote is ready</p>' +
      '<p class="guard-wc-ready-amount" id="guard-wc-ready-amount"></p>' +
      '<p class="guard-wc-ready-note">GUARD bills you directly. CID does not collect the card.</p>';
    const bindFields = $("guard-bind-fields");
    if (bindFields && bindFields.parentNode) {
      bindFields.parentNode.insertBefore(el, bindFields);
    } else {
      box.appendChild(el);
    }
    return el;
  }

  function ensureGuardWcBoundHero(box) {
    let el = box.querySelector("#guard-wc-bound");
    if (el) return el;
    el = document.createElement("div");
    el.id = "guard-wc-bound";
    el.className = "guard-wc-bound";
    el.hidden = true;
    el.innerHTML =
      '<p class="guard-wc-bound-kicker">Workers\u2019 Comp bound with GUARD</p>' +
      '<p class="guard-wc-bound-detail" id="guard-wc-bound-detail"></p>' +
      '<p class="guard-wc-bound-note">Pay with GUARD / Capita if the button is shown. CID does not collect the card. Your policies will appear in CID Connect once you sign up.</p>';
    box.appendChild(el);
    return el;
  }

  function showGuardQuoteReady(box, premium, policyNumber, capita) {
    const hero = ensureGuardWcReadyHero(box);
    const amtEl = hero.querySelector("#guard-wc-ready-amount");
    if (amtEl && premium != null) {
      amtEl.textContent =
        "$" + Number(premium).toLocaleString() + " / year";
    }
    const pol = hero.querySelector("#guard-wc-ready-policy");
    if (pol) {
      if (policyNumber) {
        pol.textContent = "Policy " + policyNumber;
        pol.hidden = false;
      } else {
        pol.hidden = true;
      }
    }
    hero.hidden = false;
    mountGuardCapitaButton(hero, capita);
    const decision = box.querySelector("#guard-wc-decision");
    if (decision) decision.hidden = true;
    const quoteBtn = $("guard-quote-btn");
    if (quoteBtn) {
      quoteBtn.classList.add("is-done");
      quoteBtn.textContent = "Quote saved";
      quoteBtn.disabled = true;
    }
    const bindBtn = $("guard-bind-btn");
    if (bindBtn) bindBtn.hidden = false;
    const referBtn = $("guard-refer-btn");
    if (referBtn) referBtn.hidden = true;
    guardWcStatus(box, "", "");
  }

  function showGuardDecision(box, data) {
    const g = (data && data.guard) || {};
    const isRefer = String(data.decision || "").toLowerCase() === "refer";
    let el = box.querySelector("#guard-wc-decision");
    if (!el) {
      el = document.createElement("div");
      el.id = "guard-wc-decision";
      const bindFields = $("guard-bind-fields");
      if (bindFields && bindFields.parentNode) {
        bindFields.parentNode.insertBefore(el, bindFields);
      } else {
        box.appendChild(el);
      }
    }
    el.className =
      "guard-wc-decision" + (isRefer ? " is-refer" : " is-decline");
    el.innerHTML =
      guardBrandHtml(g.policyNumber) +
      '<p class="guard-wc-decision-kicker">' +
      (isRefer ? "Needs underwriter review" : "Coverage not offered") +
      "</p>" +
      '<p class="guard-wc-decision-note">' +
      (data.message ||
        "Based on the information given, an agent will follow up to finalize the quote.") +
      "</p>";
    el.hidden = false;
    const ready = box.querySelector("#guard-wc-ready");
    if (ready) ready.hidden = true;
    const bindBtn = $("guard-bind-btn");
    if (bindBtn) bindBtn.hidden = true;
    const referBtn = $("guard-refer-btn");
    if (referBtn) referBtn.hidden = true;
    guardWcStatus(box, "", "");
    popupGuardKickout(data.message);
  }

  function showGuardBound(box, data) {
    const g = (data && data.guard) || {};
    const hero = ensureGuardWcBoundHero(box);
    const detail = hero.querySelector("#guard-wc-bound-detail");
    if (detail) {
      const bits = [];
      if (g.policyNumber) bits.push("Policy " + g.policyNumber);
      if (data.premium != null)
        bits.push("$" + Number(data.premium).toLocaleString() + " / yr");
      detail.textContent = bits.join(" · ");
    }
    hero.hidden = false;
    mountGuardCapitaButton(hero, data && data.capita);
    const ready = box.querySelector("#guard-wc-ready");
    if (ready) ready.hidden = true;
    const bindBtn = $("guard-bind-btn");
    if (bindBtn) bindBtn.hidden = true;
    guardWcStatus(box, "", "");
  }

  function renderGuardQuestions(host, questions) {
    host.innerHTML = "";
    (questions || []).forEach((q) => {
      const wrap = document.createElement("div");
      wrap.className = "guard-q";
      const lab = document.createElement("label");
      lab.textContent = q.questionText || q.questionCd || "Question";
      wrap.appendChild(lab);
      const type = String(q.type || "SelectOne").toLowerCase();
      if (type === "number" || type === "percentage") {
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.dataset.qcd = q.questionCd || "";
        input.dataset.qtype = "num";
        wrap.appendChild(input);
      } else if (q.options && q.options.length) {
        const sel = document.createElement("select");
        sel.dataset.qcd = q.questionCd || "";
        sel.dataset.qtype = "choice";
        const blank = document.createElement("option");
        blank.value = "";
        blank.textContent = "Select";
        sel.appendChild(blank);
        q.options.forEach((opt) => {
          const o = document.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label || opt.value;
          sel.appendChild(o);
        });
        wrap.appendChild(sel);
      } else {
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.qcd = q.questionCd || "";
        input.dataset.qtype = "text";
        wrap.appendChild(input);
      }
      host.appendChild(wrap);
    });
  }

  function collectGuardAnswers(host) {
    const answers = [];
    host.querySelectorAll("[data-qcd]").forEach((el) => {
      const cd = el.dataset.qcd;
      const val = el.value;
      if (!cd || val === "") return;
      if (el.dataset.qtype === "num") answers.push({ questionCd: cd, num: val });
      else answers.push({ questionCd: cd, response: val });
    });
    return answers;
  }

  async function fetchGuardWcConfig() {
    if (guardWcConfig) return guardWcConfig;
    try {
      const stateEl = $("state");
      const state = String(
        (stateEl && stateEl.value) || formPayload().state || "CO",
      )
        .trim()
        .slice(0, 2)
        .toUpperCase();
      const r = await fetch(
        API +
          "/api/guard/wc/config?segment=" +
          encodeURIComponent(SEGMENT) +
          "&state=" +
          encodeURIComponent(state),
      );
      guardWcConfig = await r.json();
    } catch (_) {
      guardWcConfig = { offerWc: false };
    }
    return guardWcConfig;
  }

  function wcIntentSelected() {
    const el = $("guard-wc-intent");
    return el && el.value === "yes";
  }

  function injectGuardWcIntentOnForm() {
    if ($("guard-wc-intent-wrap") || !$("quote-btn")) return;
    const wrap = document.createElement("div");
    wrap.id = "guard-wc-intent-wrap";
    wrap.className = "guard-wc-intent-wrap";
    wrap.hidden = true;
    wrap.innerHTML =
      "<label for=\"guard-wc-intent\">Would you like a <span class=\"guard-wc-em\">Workers\u2019 Comp</span> indication too?</label>" +
      "<select id=\"guard-wc-intent\" name=\"guard_wc_intent\">" +
      '<option value="no" selected>No — commercial quote only</option>' +
      '<option value="yes">Yes — show WC indication with my quote</option>' +
      "</select>" +
      '<div id="guard-wc-intent-detail" hidden>' +
      '<p class="guard-wc-intent-note">Separate policy through GUARD if you bind. Indication first — no card. You can still bind commercial coverage below without WC.</p>' +
      guardYearsEmrFieldsHtml() +
      "<label>Include owner on the WC policy?</label>" +
      '<select id="guard-owner"><option value="no">No — employees only</option><option value="yes">Yes — include me</option></select>' +
      '<div id="guard-officer-wrap" hidden>' +
      "<label>Officer / owner payroll (if included)</label>" +
      '<input id="guard-officer-payroll" type="number" min="1" step="1" placeholder="Annual remuneration"/>' +
      "</div>" +
      "</div>";
    const coverage = $("cq-coverage");
    if (coverage) coverage.insertAdjacentElement("afterend", wrap);
    else $("quote-btn").insertAdjacentElement("beforebegin", wrap);
    wireGuardYearsField();
    syncGuardYearsFromForm();
    $("guard-wc-intent").addEventListener("change", () => {
      $("guard-wc-intent-detail").hidden = !wcIntentSelected();
      if (wcIntentSelected()) {
        syncGuardYearsFromForm();
        syncGuardEmrVisibility();
        scheduleGuardAfterName();
      }
    });
    if ($("guard-owner")) {
      $("guard-owner").addEventListener("change", toggleGuardOfficerPayroll);
      toggleGuardOfficerPayroll();
    }
  }

  async function setupGuardWcIntentUi() {
    const cfg = await fetchGuardWcConfig();
    if (!cfg || !cfg.offerWc) return;
    injectGuardWcIntentOnForm();
    $("guard-wc-intent-wrap").hidden = false;
  }

  function validateGuardWcExposure() {
    const employees = Number(formPayload().num_employees || 0);
    const ownerOn = $("guard-owner") && $("guard-owner").value === "yes";
    if (employees < 1 && !ownerOn) {
      return "Workers\u2019 Comp needs employees, or include the owner on the WC policy.";
    }
    return null;
  }

  function buildGuardWcPanelHtml(mode) {
    const isQuote = mode === "quote";
    const heading = isQuote
      ? "<h3><span class=\"guard-wc-em\">Workers\u2019 Comp</span> (GUARD) \u2014 separate policy</h3>" +
        "<p class=\"guard-wc-lead\">Shown alongside your commercial quote above. Indication only until you complete a few questions and FEIN. GUARD bills you directly if you bind.</p>"
      : "<h3>Would you like a <span class=\"guard-wc-em\">Workers\u2019 Comp</span> quote as well?</h3>" +
        "<p class=\"guard-wc-lead\">Same business we just quoted \u2014 indication first, no card. GUARD bills you directly if you bind.</p>" +
        guardYearsEmrFieldsHtml() +
        "<label>Include owner on the WC policy?</label>" +
        '<select id="guard-owner"><option value="no">No \u2014 employees only</option><option value="yes">Yes \u2014 include me</option></select>' +
        '<div id="guard-officer-wrap" hidden>' +
        "<label>Officer / owner payroll (if included)</label>" +
        '<input id="guard-officer-payroll" type="number" min="1" step="1" placeholder="Annual remuneration"/>' +
        "</div>" +
        '<button type="button" id="guard-indicate-btn">Get WC indication</button>';

    return (
      heading +
      (isQuote
        ? '<button type="button" id="guard-indicate-btn" hidden>Get WC indication</button>'
        : "") +
      '<p class="guard-wc-premium" id="guard-premium" hidden></p>' +
      '<div id="guard-q-host" hidden></div>' +
      '<div id="guard-bind-fields" hidden>' +
      "<label>FEIN (required to bind)</label>" +
      '<input id="guard-fein" inputmode="numeric" maxlength="10" placeholder="xx-xxxxxxx"/>' +
      '<label class="guard-clickwrap"><input type="checkbox" id="guard-agree"/> I am authorized and the answers are true and complete.</label>' +
      '<input id="guard-sign-name" placeholder="Typed name"/>' +
      '<button type="button" id="guard-quote-btn">Submit application</button>' +
      '<button type="button" class="secondary" id="guard-bind-btn" hidden>Bind Workers\u2019 Comp</button>' +
      '<button type="button" class="secondary" id="guard-refer-btn" hidden>Send to underwriting</button>' +
      "</div>"
    );
  }

  function wireGuardWcBox(box) {
    if (!box || box.dataset.wired === "1") return;
    box.dataset.wired = "1";

    const indicateBtn = $("guard-indicate-btn");
    if (indicateBtn) {
      indicateBtn.addEventListener("click", async () => {
        await executeGuardIndicate(box);
      });
    }

    const ownerSel = $("guard-owner");
    if (ownerSel) {
      ownerSel.addEventListener("change", toggleGuardOfficerPayroll);
      toggleGuardOfficerPayroll();
    }
    wireGuardFeinInput();

    $("guard-quote-btn").addEventListener("click", async () => {
      const feinErr = feinValueError($("guard-fein").value);
      if (feinErr) {
        guardWcStatus(box, "err", feinErr);
        return;
      }
      const btn = $("guard-quote-btn");
      btn.disabled = true;
      guardWcStatus(box, "", "Submitting your application\u2026");
      try {
        const ownerOn = $("guard-owner") && $("guard-owner").value === "yes";
        const officerEl = $("guard-officer-payroll");
        const res = await fetch(API + "/api/guard/wc/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submission_public_id: session.submission_public_id,
            legal_entity: $("guard-legal").value,
            fein: $("guard-fein").value,
            experience_mod: guardExperienceModValue(),
            owner_on_wc: ownerOn,
            owner_payroll:
              ownerOn && officerEl && officerEl.value
                ? officerEl.value
                : undefined,
            answers: collectGuardAnswers($("guard-q-host")),
          }),
        });
        const data = await res.json();
        if (!data.ok) {
          const detail =
            (data.guard && data.guard.msgStatusDesc) ||
            data.message ||
            data.error ||
            "Quote failed";
          throw new Error(detail);
        }
        const prem = data.guard && data.guard.premium;
        if (data.bindable) {
          if (data.guard && data.guard.premium != null) {
            session.guardPremium = Number(data.guard.premium);
          }
          showGuardQuoteReady(
            box,
            prem,
            data.guard && data.guard.policyNumber,
            data.capita,
          );
        } else {
          showGuardDecision(box, data);
        }
      } catch (err) {
        guardWcStatus(box, "err", err.message || String(err));
      } finally {
        btn.disabled = false;
      }
    });

    $("guard-bind-btn").addEventListener("click", async () => {
      if (!$("guard-agree").checked) {
        guardWcStatus(box, "err", "Please check the attestation to bind.");
        return;
      }
      const btn = $("guard-bind-btn");
      btn.disabled = true;
      try {
        const res = await fetch(API + "/api/guard/wc/bind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submission_public_id: session.submission_public_id,
            clickwrap_agreed: true,
            clickwrap_name:
              $("guard-sign-name").value || formPayload().first_name,
          }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.message || data.error || "Bind failed");
        session.guardWcBound = true;
        showGuardBound(box, {
          guard: data.guard,
          premium: session.guardPremium,
          capita: data.capita,
        });
      } catch (err) {
        guardWcStatus(box, "err", err.message || String(err));
        btn.disabled = false;
      }
    });

    const referBtn = $("guard-refer-btn");
    if (referBtn) {
      referBtn.addEventListener("click", async () => {
        referBtn.disabled = true;
        guardWcStatus(box, "", "Sending to a GUARD underwriter\u2026");
        try {
          const res = await fetch(API + "/api/guard/wc/refer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              submission_public_id: session.submission_public_id,
            }),
          });
          const data = await res.json();
          if (!data.ok) {
            throw new Error(data.message || data.error || "Referral failed");
          }
          showGuardDecision(box, {
            decision: "refer",
            message:
              data.message ||
              "A GUARD underwriter will review this application. It is not bound.",
            guard: data.guard,
          });
          referBtn.hidden = true;
        } catch (err) {
          guardWcStatus(box, "err", err.message || String(err));
          referBtn.disabled = false;
        }
      });
    }
  }

  async function executeGuardIndicate(box) {
    if (!box || !session.submission_public_id) return;
    syncGuardYearsFromForm();
    const exposureErr = validateGuardWcExposure();
    if (exposureErr) {
      guardWcStatus(box, "err", exposureErr);
      return;
    }
    const indicateBtn = $("guard-indicate-btn");
    if (indicateBtn) indicateBtn.disabled = true;
    guardWcStatus(box, "", "Getting WC indication\u2026");
    try {
      const res = await fetch(API + "/api/guard/wc/indicate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submission_public_id: session.submission_public_id,
          segment: SEGMENT,
          legal_entity: $("guard-legal").value,
          years_in_business: $("guard-years").value,
          experience_mod: guardExperienceModValue(),
          owner_on_wc: $("guard-owner").value === "yes",
          owner_payroll:
            $("guard-owner").value === "yes" &&
            $("guard-officer-payroll") &&
            $("guard-officer-payroll").value
              ? $("guard-officer-payroll").value
              : undefined,
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.message || data.error || "Indication failed");
      if (data.popup || data.decision === "refer" || data.decision === "decline") {
        showGuardDecision(box, data);
        return;
      }
      const prem = data.guard && data.guard.premium;
      const premEl = $("guard-premium");
      premEl.hidden = false;
      if (prem) {
        session.guardPremium = Number(prem);
        premEl.textContent =
          "Indication: $" +
          Number(prem).toLocaleString() +
          " / yr \u2014 not bindable yet.";
      } else {
        const g = data.guard || {};
        const bits = [];
        if (g.policyNumber) bits.push("Policy " + g.policyNumber);
        if (g.msgStatusCd) bits.push(g.msgStatusCd);
        if (g.policyStatusCd) bits.push(g.policyStatusCd);
        if (g.remarks && g.remarks.length) bits.push(g.remarks.join(" \u00b7 "));
        if (g.rqUid) bits.push("RqUID " + g.rqUid);
        premEl.textContent = bits.length
          ? "Indication: " + bits.join(" \u00b7 ")
          : "Indication submitted \u2014 GUARD did not return a premium yet.";
      }
      guardWcStatus(box, "ok", data.disclaimer || "");
      const qRes = await fetch(API + "/api/guard/wc/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submission_public_id: session.submission_public_id,
          segment: SEGMENT,
        }),
      });
      const qData = await qRes.json();
      if (qData.ok && qData.questions && qData.questions.length) {
        const host = $("guard-q-host");
        host.hidden = false;
        renderGuardQuestions(host, qData.questions);
      }
      $("guard-bind-fields").hidden = false;
      wireGuardFeinInput();
    } catch (err) {
      guardWcStatus(box, "err", err.message || String(err));
    } finally {
      if (indicateBtn) indicateBtn.disabled = false;
    }
  }

  async function mountGuardWcQuoteCard() {
    if ($("guard-wc-box") && $("guard-wc-quote-card")) {
      return $("guard-wc-box");
    }
    const quoteBox = $("quote-box");
    if (!quoteBox) return null;

    const card = document.createElement("div");
    card.id = "guard-wc-quote-card";
    card.className = "card guard-wc-quote-card show";
    const box = document.createElement("div");
    box.id = "guard-wc-box";
    box.className = "guard-wc-box guard-wc-box--quote";
    box.innerHTML = buildGuardWcPanelHtml("quote");
    card.appendChild(box);
    quoteBox.insertAdjacentElement("afterend", card);
    wireGuardWcBox(box);
    wireGuardYearsField();
    syncGuardYearsFromForm();
    return box;
  }

  async function mountGuardWcPostBindOffer() {
    const successBox = $("success-box");
    if (!successBox || $("guard-wc-box")) return;
    const cfg = await fetchGuardWcConfig();
    if (!cfg || !cfg.offerWc) return;

    const box = document.createElement("div");
    box.id = "guard-wc-box";
    box.className = "guard-wc-box";
    box.innerHTML = buildGuardWcPanelHtml("postbind");

    const connectBtn = $("connect-btn");
    if (connectBtn && connectBtn.parentNode) {
      connectBtn.insertAdjacentElement("afterend", box);
    } else {
      successBox.appendChild(box);
    }
    wireGuardWcBox(box);
  }

  async function startGuardWcWithQuote() {
    const box = await mountGuardWcQuoteCard();
    if (box) await executeGuardIndicate(box);
  }

  function showSuccess(connectUrl) {
    $("err-box").classList.remove("show");
    $("err-box").textContent = "";
    $("quote-box").classList.remove("show");
    $("payment-section")?.classList.remove("show");
    const demoBtn = $("demo-btn");
    if (demoBtn) demoBtn.style.display = "none";
    const formCard = $("cq-form")?.closest(".card");
    if (formCard) formCard.style.display = "none";

    const successBox = $("success-box");
    if (successBox) {
      const h2 = successBox.querySelector("h2");
      if (h2) h2.textContent = "Congratulations — you're covered!";
      successBox.classList.add("show");
      successBox.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    const connectBtn = $("connect-btn");
    if (connectBtn) connectBtn.textContent = "Sign up for CID Connect";

    const base = connectUrl || "https://app.cid.famous.ai";
    const url =
      base +
      (base.includes("?") ? "&" : "?") +
      "email=" +
      encodeURIComponent(session.email || "");
    if (connectBtn) {
      connectBtn.onclick = () => {
        location.href = url;
      };
    }
    ensureConnectBenefitsOnSuccess();
    if (session.wcIntentDeclined && !session.guardWcBound) {
      mountGuardWcPostBindOffer();
    }
    const guardCard = $("guard-wc-quote-card");
    if (guardCard && wcIntentSelected() && !session.guardWcBound) {
      const successBox = $("success-box");
      if (successBox) successBox.insertAdjacentElement("afterend", guardCard);
    }
  }

  function wireForm() {
    $("is_owner").addEventListener("change", refreshDynamicForm);
    $("business_class").addEventListener("change", refreshDynamicForm);
    const stateEl = $("state");
    if (stateEl) stateEl.addEventListener("change", refreshDynamicForm);

    $("cq-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!validateBeforeQuote()) return;
      syncGuardYearsFromForm();
      $("err-box").classList.remove("show");
      $("quote-btn").disabled = true;
      cqAnalytics.lastStep = "quote";
      cqAnalytics.quoteRequested = true;
      cqAnalytics.track(
        "quote_requested",
        "quote",
        cqAnalytics.funnelMeta({ prefill_present: prefillPresenceMeta() }),
      );
      const quoteStarted = typeof performance !== "undefined" ? performance.now() : 0;
      try {
        const res = await fetch(API + "/api/coterie/connectquote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            segment: SEGMENT,
            business_class: selectedBusinessClass(),
            site_domain: location.hostname,
            submission_public_id: session.submission_public_id || undefined,
            cq_session_id: cqSessionId(),
            formData: formPayload(),
          }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.message || data.error || "Quote failed");
        if (data.rail === "traditional") {
          redirectTraditional(
            data.message || "Redirecting to our full application…",
            data.reason,
          );
          return;
        }
        const q = data.coterie?.quote;
        if (!q?.isSuccess) {
          const coterieErr =
            (Array.isArray(q?.errors) && q.errors[0]) ||
            data.coterie?.bindBlocked?.message ||
            data.message ||
            "Quote unavailable";
          throw new Error(coterieErr);
        }
        session.submission_public_id = data.submission_public_id;
        session.quote_id = q.quoteId;
        session.email = formPayload().contact_email;
        session.quote = q;
        session.exclusions = data.coterie?.exclusions || [];
        session.wcIntentDeclined = !wcIntentSelected();
        const latencyMs = Math.round(
          (typeof performance !== "undefined" ? performance.now() : 0) - quoteStarted,
        );
        cqAnalytics.quoteReturned = true;
        const premiumAnnual = Number(q.premium || q.totalYearlyOwed || 0) || null;
        cqAnalytics.track(
          "quote_returned",
          "quote",
          cqAnalytics.funnelMeta({
            latency_ms: latencyMs,
            premium_annual: premiumAnnual,
          }),
        );
        cqAnalytics.lastStep = "quote_result";
        updatePremiumDisplay();
        $("quote-box").classList.add("show");
        $("payment-section").classList.add("show");
        const formCard = $("cq-form")?.closest(".card");
        if (formCard) formCard.classList.add("cq-form-receded");
        if (demoEnabled && !paymentBindReady) {
          applyInterimDemoPaymentUi();
        } else {
          applyPaymentSectionLabels();
        }
        $("quote-box").scrollIntoView({ behavior: "smooth", block: "start" });
        scheduleGuardAfterName();
      } catch (err) {
        cqAnalytics.track(
          "quote_error",
          "quote",
          cqAnalytics.funnelMeta({
            error: String(err.message || err).slice(0, 200),
          }),
        );
        showErr(err.message || String(err));
      } finally {
        $("quote-btn").disabled = false;
      }
    });

    $("pay-btn").addEventListener("click", async () => {
      cqAnalytics.bindClicked = true;
      cqAnalytics.track("bind_clicked", "bind", cqAnalytics.funnelMeta());
      if (!validateBeforeBind()) return;
      const named = await saveContactName();
      if (!named?.ok) {
        showErr(named?.message || "Enter your first and last name before payment.");
        return;
      }
      if (named.premium_changed) return;
      scheduleGuardAfterName();
      if (!stripe || !cardElement) {
        showErr(
          demoEnabled
            ? "Use Complete bind — demo (no charge) below."
            : "Payment not configured — contact support.",
        );
        return;
      }
      const bindEmail = String(
        formPayload().contact_email || session.email || "",
      ).trim();
      if (!bindEmail) {
        showErr(
          "Email is required before payment. Enter your email above and tap Get instant quote again.",
        );
        return;
      }
      session.email = bindEmail;
      $("pay-btn").disabled = true;
      if ($("demo-btn")) $("demo-btn").disabled = true;
      try {
        const tokenResult = await stripe.createToken(cardElement);
        if (tokenResult.error) throw new Error(tokenResult.error.message);

        const res = await fetch(API + "/api/coterie/bind", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submission_public_id: session.submission_public_id,
            quote_id: session.quote_id,
            stripe_token: tokenResult.token.id,
            payment_plan: selectedPaymentPlan(),
            contact_email: bindEmail,
          }),
        });
        const data = await res.json();
        if (data.ok && data.connect_url) {
          showSuccess(data.connect_url);
          return;
        }

        // Sandbox: payment token accepted but Coterie bind may still fail — finalize policy spine automatically.
        if (demoEnabled) {
          const demo = await callDemoFinalize();
          showSuccess(demo.connect_url);
          return;
        }

        const bindMsg =
          data.message ||
          data.error ||
          data.coterie?.errors?.[0]?.message ||
          data.coterie?.errors?.[0] ||
          "Bind failed";
        throw new Error(
          data.hint ? bindMsg + " " + data.hint : bindMsg,
        );
      } catch (err) {
        if (demoEnabled && session.submission_public_id) {
          try {
            const demo = await callDemoFinalize();
            showSuccess(demo.connect_url);
            return;
          } catch (_) {
            /* fall through to error below */
          }
        }
        showErr(err.message || String(err));
      } finally {
        $("pay-btn").disabled = false;
        if ($("demo-btn") && !$("success-box")?.classList.contains("show")) {
          $("demo-btn").disabled = false;
        }
      }
    });

    $("demo-btn").addEventListener("click", async () => {
      cqAnalytics.bindClicked = true;
      cqAnalytics.track("bind_clicked", "bind_demo", cqAnalytics.funnelMeta());
      if (!validateBeforeBind()) return;
      const named = await saveContactName();
      if (!named?.ok) {
        showErr(named?.message || "Enter your first and last name before payment.");
        return;
      }
      if (named.premium_changed) return;
      scheduleGuardAfterName();
      $("demo-btn").disabled = true;
      try {
        const data = await callDemoFinalize();
        showSuccess(data.connect_url);
      } catch (err) {
        showErr(err.message || String(err));
      } finally {
        if (!$("success-box")?.classList.contains("show")) {
          $("demo-btn").disabled = false;
        }
      }
    });

  }

  async function init() {
    wireCqAnalytics();
    ensureConnectBenefits();
    ensureContactPhoneField();
    relaxNameRequiredFields();
    initEmployeeCountField();
    layoutQuoteForm();
    wireNameForBind();
    applyPrefill();
    applyPartnerDemoDefaults();
    await setupAddressLookup().catch(() => {});
    await loadBusinessClasses();
    wireForm();
    await refreshDynamicForm();
    if (selectedBusinessClass() && !$("is_owner").value) {
      const host = $("cq-dynamic");
      if (host) {
        host.innerHTML =
          '<p class="cq-placeholder">Select ownership above to see coverage options.</p>';
      }
    }
    await loadConfig().catch(() => {});
    await setupGuardWcIntentUi().catch(() => {});
    const stateEl = $("state");
    if (stateEl) {
      stateEl.addEventListener("change", () => {
        guardWcConfig = null;
        setupGuardWcIntentUi().catch(() => {});
      });
    }
  }

  /** Re-apply interim demo UI when quote box is already open before config returned. */
  function onConfigReady() {
    if (demoEnabled && !paymentBindReady && $("quote-box")?.classList.contains("show")) {
      applyInterimDemoPaymentUi();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
