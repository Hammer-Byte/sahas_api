const { logger } = require("sahas_utils");

function authKeyMasked(authKey) {
    return `***${String(authKey).slice(-4)}`;
}

function msg91Failed(response, body) {
    return (
        !response?.ok ||
        body?.type === "error" ||
        body?.type === "Error" ||
        body?.hasError === true ||
        String(body?.status || "").toLowerCase() === "error"
    );
}

async function msg91Fetch({ method = "GET", url, body }) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;

    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured — set MSG91_AUTH_KEY and MSG91_WHATSAPP_NUMBER" },
        };
    }

    logger.info(`MSG91 WA ${method} → ${url}`);
    logger.info(`MSG91 WA headers → authkey: ${authKeyMasked(authKey)}`);
    if (body) {
        logger.info(`MSG91 WA body → ${JSON.stringify(body)}`);
    }

    const response = await fetch(url, {
        method,
        headers: {
            accept: "application/json",
            authkey: authKey,
            "content-type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
    });

    const rawText = await response.text();
    let parsed = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = { raw: rawText };
    }

    logger.info(`MSG91 WA ← http=${response.status} body=${rawText?.slice?.(0, 2000) || rawText}`);

    if (msg91Failed(response, parsed)) {
        return { ok: false, status: response.status, body: parsed };
    }
    return { ok: true, status: response.status, body: parsed };
}

function isHttpUrl(value) {
    return /^https?:\/\//i.test(String(value || "").trim());
}

function filenameFromUrl(url, fallback = "sample.bin") {
    try {
        const pathname = new URL(url).pathname || "";
        const base = pathname.split("/").filter(Boolean).pop();
        return base || fallback;
    } catch {
        return fallback;
    }
}

function mimeFromFilename(filename = "", fallback = "application/octet-stream") {
    const ext = String(filename).split(".").pop().toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "png") return "image/png";
    if (ext === "mp4") return "video/mp4";
    if (ext === "pdf") return "application/pdf";
    return fallback;
}

function pickSampleHandle(sampleBody) {
    const data = sampleBody?.data ?? sampleBody;
    if (typeof data === "string" && data.trim()) return data.trim();
    const candidates = [
        data?.url,
        data?.header_handle,
        data?.handle,
        data?.file_url,
        data?.media_url,
        Array.isArray(data?.header_handle) ? data.header_handle[0] : null,
    ];
    for (const value of candidates) {
        if (value != null && String(value).trim()) return String(value).trim();
    }
    return null;
}

async function msg91FormFetch({ url, formData }) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;
    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured — set MSG91_AUTH_KEY and MSG91_WHATSAPP_NUMBER" },
        };
    }

    logger.info(`MSG91 WA POST → ${url}`);
    logger.info(`MSG91 WA headers → authkey: ${authKeyMasked(authKey)}`);

    const response = await fetch(url, {
        method: "POST",
        headers: {
            accept: "application/json",
            authkey: authKey,
        },
        body: formData,
    });

    const rawText = await response.text();
    let parsed = null;
    try {
        parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
        parsed = { raw: rawText };
    }

    logger.info(`MSG91 WA ← http=${response.status} body=${rawText?.slice?.(0, 2000) || rawText}`);

    if (msg91Failed(response, parsed)) {
        return { ok: false, status: response.status, body: parsed };
    }
    return { ok: true, status: response.status, body: parsed };
}

/**
 * MSG91 dashboard sample flow:
 * 1) GET file-upload signed URL
 * 2) PUT file bytes
 * 3) POST sample-media-upload with file_key
 * The returned URL/handle is what create-template expects in header_handle.
 */
async function uploadWhatsAppTemplateSample({ buffer, filename, mime } = {}) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;
    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured — set MSG91_AUTH_KEY and MSG91_WHATSAPP_NUMBER" },
        };
    }
    if (!buffer || !buffer.length) {
        return { ok: false, status: 400, body: { error: "Sample media file is empty" } };
    }

    const safeName = String(filename || "sample.jpg").replace(/[^\w.\-]+/g, "_");
    const contentType = mime || mimeFromFilename(safeName, "image/jpeg");
    const params = new URLSearchParams({
        filename: safeName,
        content_type: contentType,
        upload_type: "sample_media",
        file_size: String(buffer.length),
    });
    const signed = await msg91Fetch({
        method: "GET",
        url: `https://control.msg91.com/api/v5/whatsapp/file-upload/?${params.toString()}`,
    });
    if (!signed.ok) {
        return signed;
    }

    const uploadUrl = signed.body?.data?.upload_url || signed.body?.upload_url;
    const fileKey = signed.body?.data?.key || signed.body?.key;
    if (!uploadUrl || !fileKey) {
        return {
            ok: false,
            status: 502,
            body: { error: "MSG91 did not return a sample upload URL", msg91: signed.body },
        };
    }

    logger.info(`MSG91 WA PUT sample bytes → signed upload (${buffer.length} bytes)`);
    const putResponse = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: buffer,
    });
    if (!putResponse.ok) {
        const putText = await putResponse.text();
        logger.info(`MSG91 WA sample PUT ← http=${putResponse.status} body=${putText?.slice?.(0, 500) || putText}`);
        return {
            ok: false,
            status: putResponse.status || 502,
            body: { error: "Failed to upload sample media to MSG91 storage", detail: putText?.slice?.(0, 500) || putText },
        };
    }

    const formData = new FormData();
    formData.append("whatsapp_number", String(integratedNumber));
    formData.append("file_key", String(fileKey));
    const sample = await msg91FormFetch({
        url: "https://control.msg91.com/api/v5/whatsapp/sample-media-upload/",
        formData,
    });
    if (!sample.ok) {
        return sample;
    }

    const handle = pickSampleHandle(sample.body);
    if (!handle) {
        return {
            ok: false,
            status: 502,
            body: { error: "MSG91 sample upload did not return a media handle", msg91: sample.body },
        };
    }
    return { ok: true, status: 200, handle, body: sample.body };
}

async function downloadSampleBuffer(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to download sample media (${response.status})`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const mime = response.headers.get("content-type") || mimeFromFilename(filenameFromUrl(url));
    return { buffer: Buffer.from(arrayBuffer), mime };
}

async function resolveMediaHeaderSamples(components = []) {
    if (!Array.isArray(components) || !components.length) {
        return { ok: true, components };
    }

    const next = [];
    for (const component of components) {
        const type = String(component?.type || "").toUpperCase();
        const format = String(component?.format || "").toUpperCase();
        if (type === "CAROUSEL" && Array.isArray(component?.cards)) {
            // every card has its own media header sample: upload each one the same way
            const cards = [];
            for (const card of component.cards) {
                const inner = await resolveMediaHeaderSamples(card?.components || []);
                if (!inner.ok) return inner;
                cards.push({ ...card, components: inner.components });
            }
            next.push({ ...component, cards });
            continue;
        }
        if (type !== "HEADER" || !["IMAGE", "VIDEO", "DOCUMENT"].includes(format)) {
            next.push(component);
            continue;
        }

        const rawHandles = component?.example?.header_handle || component?.example?.header_url || [];
        const handles = Array.isArray(rawHandles) ? rawHandles : [rawHandles];
        const resolved = [];
        for (const handle of handles) {
            const value = String(handle || "").trim();
            if (!value) continue;
            if (!isHttpUrl(value)) {
                resolved.push(value);
                continue;
            }
            try {
                const downloaded = await downloadSampleBuffer(value);
                const uploaded = await uploadWhatsAppTemplateSample({
                    buffer: downloaded.buffer,
                    filename: filenameFromUrl(
                        value,
                        format === "VIDEO" ? "sample.mp4" : format === "DOCUMENT" ? "sample.pdf" : "sample.jpg",
                    ),
                    mime: downloaded.mime,
                });
                if (!uploaded.ok) {
                    return uploaded;
                }
                resolved.push(uploaded.handle);
            } catch (error) {
                return {
                    ok: false,
                    status: 400,
                    body: { error: error?.message || "Failed to prepare sample media for MSG91" },
                };
            }
        }

        if (!resolved.length) {
            return {
                ok: false,
                status: 400,
                body: { error: "Media header templates require a sample media file" },
            };
        }

        next.push({
            ...component,
            example: { header_handle: resolved },
        });
    }

    return { ok: true, components: next };
}

function normalizeRejectionReason(value) {
    if (value == null || value === "") return null;
    const reason = String(value).trim();
    if (!reason || reason.toUpperCase() === "NONE") return null;
    return reason;
}

function pickStatus(entry, languageEntry) {
    const candidates = [languageEntry?.status, languageEntry?.template_status, entry?.status, entry?.template_status];
    let status = "pending";
    for (const value of candidates) {
        if (value == null || value === "") continue;
        status = String(value).toLowerCase();
        break;
    }

    // MSG91 sometimes keeps status=pending while rejection_reason is set (e.g. INVALID_FORMAT).
    const rejection = normalizeRejectionReason(
        languageEntry?.rejected_reason || languageEntry?.rejection_reason || entry?.rejected_reason || entry?.rejection_reason,
    );
    if (rejection && status !== "approved") {
        return "rejected";
    }
    return status;
}

function extractComponents(entry, languageEntry) {
    // MSG91 Get Templates (client panel) returns body/header under `code`,
    // while some payloads use `components` / `component`.
    const fromLang = languageEntry?.components || languageEntry?.component || languageEntry?.code || null;
    const fromEntry = entry?.components || entry?.component || entry?.code || null;
    const picked = fromLang || fromEntry || [];
    return Array.isArray(picked) ? picked : [];
}

/**
 * Normalize MSG91 get-templates payload into a stable Sahas DTO list.
 * Handles flat templates and nested languages[].status shapes.
 */
function normalizeTemplates(msg91Body) {
    const rawList = Array.isArray(msg91Body?.data)
        ? msg91Body.data
        : Array.isArray(msg91Body)
          ? msg91Body
          : Array.isArray(msg91Body?.data?.data)
            ? msg91Body.data.data
            : [];

    const templates = [];

    for (const entry of rawList) {
        if (!entry || typeof entry !== "object") continue;

        const name = entry.name || entry.template_name || entry.templateName;
        if (!name) continue;

        const languages = Array.isArray(entry.languages) ? entry.languages : null;
        if (languages?.length) {
            for (const languageEntry of languages) {
                // Prefer explicit language fields. Do NOT use `code` — MSG91 uses `code` for components[].
                const languageRaw =
                    languageEntry?.language ||
                    languageEntry?.language_code ||
                    (typeof languageEntry?.code === "string" ? languageEntry.code : null) ||
                    entry.language ||
                    "en";
                templates.push({
                    name: String(name),
                    language: String(languageRaw),
                    status: pickStatus(entry, languageEntry),
                    category: languageEntry?.category || entry.category || null,
                    namespace: languageEntry?.namespace || entry.namespace || null,
                    template_id:
                        languageEntry?.id ||
                        languageEntry?.template_id ||
                        languageEntry?.msg91_template_id ||
                        entry.template_id ||
                        entry.id ||
                        null,
                    components: extractComponents(entry, languageEntry),
                    variables: languageEntry?.variables || entry.variables || null,
                    rejection_reason: normalizeRejectionReason(
                        languageEntry?.rejected_reason ||
                            languageEntry?.rejection_reason ||
                            entry.rejected_reason ||
                            entry.rejection_reason,
                    ),
                });
            }
            continue;
        }

        templates.push({
            name: String(name),
            language: String(entry.language || entry.language_code || "en"),
            status: pickStatus(entry, null),
            category: entry.category || null,
            namespace: entry.namespace || null,
            template_id: entry.template_id || entry.id || null,
            components: extractComponents(entry, null),
            rejection_reason: normalizeRejectionReason(entry.rejected_reason || entry.rejection_reason),
        });
    }

    return templates;
}

function getBodyVariableCount(components, languageOrEntry = null) {
    const list = Array.isArray(components) ? components : [];
    const body = list.find((c) => String(c?.type || "").toUpperCase() === "BODY");
    if (body?.text) {
        const matches = String(body.text).match(/\{\{\s*[\w]+\s*\}\}/g);
        if (matches?.length) return matches.length;
    }
    // Fallback: MSG91 may expose variables: ["body_1","body_2",...] without body text
    const vars = languageOrEntry?.variables || languageOrEntry?.variable || null;
    if (Array.isArray(vars)) {
        return vars.filter((v) => /^body[_-]?\d+$/i.test(String(v))).length;
    }
    return 0;
}

function getHeaderFormat(components) {
    const list = Array.isArray(components) ? components : [];
    const header = list.find((c) => String(c?.type || "").toUpperCase() === "HEADER");
    if (!header) return "NONE";
    return String(header.format || header.type || "TEXT").toUpperCase();
}

function enrichTemplate(dto) {
    return {
        ...dto,
        header_format: getHeaderFormat(dto.components),
        body_variable_count: getBodyVariableCount(dto.components, dto),
    };
}

async function getWhatsAppTemplates({
    template_status,
    template_name,
    template_language,
    page_num = 1,
    page_size = 50,
    pagination = true,
} = {}) {
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;
    if (!integratedNumber) {
        return { ok: false, status: 500, body: { error: "MSG91_WHATSAPP_NUMBER not set" }, templates: [] };
    }

    const params = new URLSearchParams();
    if (pagination) {
        params.set("pagination", "true");
        params.set("page_num", String(page_num || 1));
        params.set("page_size", String(page_size || 50));
    }
    if (template_status) params.set("template_status", String(template_status));
    if (template_name) params.set("template_name", String(template_name));
    if (template_language) params.set("template_language", String(template_language));

    const url = `https://control.msg91.com/api/v5/whatsapp/get-template-client/${integratedNumber}?${params.toString()}`;

    const result = await msg91Fetch({ method: "GET", url });
    if (!result.ok) {
        return { ...result, templates: [] };
    }

    const templates = normalizeTemplates(result.body).map(enrichTemplate);
    return { ...result, templates };
}

async function createWhatsAppTemplate(payload) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;

    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured" },
        };
    }

    const resolved = await resolveMediaHeaderSamples(payload?.components || []);
    if (!resolved.ok) {
        return resolved;
    }

    const url = "https://api.msg91.com/api/v5/whatsapp/client-panel-template/";
    const body = {
        integrated_number: integratedNumber,
        ...payload,
        components: resolved.components,
    };

    return msg91Fetch({ method: "POST", url, body });
}

/**
 * Edit a WhatsApp template by MSG91 template_id (language/template id from Get Templates).
 * Docs: PUT control.msg91.com/api/v5/whatsapp/client-panel-template/{template_id}/
 */
async function editWhatsAppTemplate({ template_id, components, button_url }) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;
    const id = String(template_id || "").trim();

    if (!id) {
        return { ok: false, status: 400, body: { error: "template_id is required" } };
    }
    if (!Array.isArray(components) || !components.length) {
        return { ok: false, status: 400, body: { error: "components are required" } };
    }

    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured" },
        };
    }

    const resolved = await resolveMediaHeaderSamples(components);
    if (!resolved.ok) {
        return resolved;
    }

    const url = `https://control.msg91.com/api/v5/whatsapp/client-panel-template/${encodeURIComponent(id)}/`;
    const body = {
        integrated_number: String(integratedNumber),
        components: resolved.components,
        ...(button_url != null ? { button_url: !!button_url } : {}),
    };

    return msg91Fetch({ method: "PUT", url, body });
}

/**
 * Delete a WhatsApp template by name (MSG91 client-panel).
 * Docs: DELETE control.msg91.com/api/v5/whatsapp/client-panel-template/
 */
async function deleteWhatsAppTemplate({ template_name }) {
    const authKey = process.env.MSG91_AUTH_KEY;
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER;
    const name = String(template_name || "").trim();

    if (!name) {
        return { ok: false, status: 400, body: { error: "template_name is required" } };
    }

    if (!authKey || !integratedNumber) {
        return {
            ok: false,
            status: 500,
            body: { error: "WhatsApp provider not configured" },
        };
    }

    const params = new URLSearchParams({
        integrated_number: String(integratedNumber),
        template_name: name,
    });
    const url = `https://control.msg91.com/api/v5/whatsapp/client-panel-template/?${params.toString()}`;
    return msg91Fetch({ method: "DELETE", url });
}

async function getWhatsAppLogs({ startDate, endDate, requestId, fields, limit } = {}) {
    const params = new URLSearchParams();
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    if (requestId) params.set("requestId", requestId);
    if (fields) params.set("fields", fields);
    if (limit) params.set("limit", String(limit));

    const url = `https://control.msg91.com/api/v5/report/logs/wa?${params.toString()}`;
    return msg91Fetch({ method: "GET", url });
}

async function getWhatsAppAnalytics({ startDate, endDate } = {}) {
    const params = new URLSearchParams();
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);

    const url = `https://control.msg91.com/api/v5/report/analytics/p/wa?${params.toString()}`;
    return msg91Fetch({ method: "GET", url });
}

module.exports = {
    getWhatsAppTemplates,
    createWhatsAppTemplate,
    editWhatsAppTemplate,
    deleteWhatsAppTemplate,
    getWhatsAppLogs,
    getWhatsAppAnalytics,
    normalizeTemplates,
    enrichTemplate,
    getBodyVariableCount,
    getHeaderFormat,
    uploadWhatsAppTemplateSample,
    resolveMediaHeaderSamples,
};
