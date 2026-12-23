const { normalizeTemplateName } = require("./wa_template_help");
const { validateButtons } = require("./wa_template_buttons");
const { validateTypedComponents, checkCategory } = require("./wa_template_types");
const { buildLimitedTimeOfferComponents } = require("./wa_template_preview");

const TEMPLATE_NAME_RE = /^[a-z0-9_]+$/;

function validateTemplateComponents(body, { requireMediaSample = true } = {}) {
    const components = Array.isArray(body?.components) ? body.components : null;
    if (!components?.length) {
        return { error: "components are required" };
    }
    const bodyComp = components.find((c) => String(c?.type || "").toUpperCase() === "BODY");
    if (!bodyComp?.text) {
        return { error: "BODY component with text is required" };
    }
    const text = String(bodyComp.text).trim();
    // MSG91 rejects vars at the very start/end, including when only punctuation follows the last var.
    const textNoEdgePunct = text.replace(/^[\s.!,;:?\-]+|[\s.!,;:?\-]+$/g, "");
    if (/^\{\{\s*[\w]+\s*\}\}/.test(textNoEdgePunct) || /\{\{\s*[\w]+\s*\}\}$/.test(textNoEdgePunct)) {
        return { error: "BODY text cannot start or end with a variable (MSG91 rule)" };
    }
    const positionalVars = [...text.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
    if (positionalVars.length) {
        const uniqueSorted = [...new Set(positionalVars)].sort((a, b) => a - b);
        for (let i = 0; i < uniqueSorted.length; i++) {
            if (uniqueSorted[i] !== i + 1) {
                return { error: "BODY variables must be sequential starting at {{1}} (no skipped numbers)" };
            }
        }
    }
    const header = components.find((c) => String(c?.type || "").toUpperCase() === "HEADER");
    const headerFormat = header ? String(header.format || "").toUpperCase() : "NONE";
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(headerFormat) && requireMediaSample) {
        const handle = header?.example?.header_handle || header?.example?.header_url;
        if (!handle || (Array.isArray(handle) && !handle.length)) {
            return { error: "Media header templates require a sample media (header_handle / sample URL)" };
        }
    }
    if (headerFormat === "AUDIO") {
        return { error: "Audio is not supported in WhatsApp marketing template headers" };
    }

    const nextComponents = [...components];

    // buttons: website links, a call button and quick replies (see libs/wa_template_buttons.js)
    if (Array.isArray(body?.buttons) && body.buttons.length) {
        const checkedButtons = validateButtons(body.buttons);
        if (checkedButtons.error) {
            return { error: checkedButtons.error };
        }
        nextComponents.push({ type: "BUTTONS", buttons: checkedButtons.buttons });
        return { components: nextComponents, button_url: checkedButtons.hasUrl };
    }

    // older single website button
    const ctaUrl = body?.cta_url != null ? String(body.cta_url).trim() : "";
    const ctaLabel = body?.cta_label != null ? String(body.cta_label).trim() : "Open";
    if (ctaUrl) {
        nextComponents.push({
            type: "BUTTONS",
            buttons: [{ type: "URL", text: ctaLabel || "Open", url: ctaUrl }],
        });
    }

    return {
        components: nextComponents,
        button_url: body?.button_url === true || !!ctaUrl,
    };
}

function validateLimitedTimeOfferBody(body) {
    const offerText = String(body?.offer_text || "").trim();
    const couponCode = String(body?.coupon_code || "").trim();
    const ctaUrl = String(body?.cta_url || "").trim();
    const ctaLabel = String(body?.cta_label || "Visit").trim();
    if (!offerText || offerText.length > 16) {
        return { error: "Limited Time Offer text is required and must be 16 characters or less" };
    }
    if (!couponCode || couponCode.length > 15) {
        return { error: "Sample coupon is required and must be 15 characters or less" };
    }
    if (!ctaUrl) {
        return { error: "Visit website URL is required for Limited Time Offer" };
    }
    const components = Array.isArray(body?.components) ? body.components : [];
    const bodyComp = components.find((item) => String(item?.type || "").toUpperCase() === "BODY");
    if (!bodyComp?.text) {
        return { error: "BODY component with text is required" };
    }
    const header = components.find((item) => String(item?.type || "").toUpperCase() === "HEADER");
    const headerFormat = header ? String(header.format || "").toUpperCase() : "NONE";
    if (header && !["IMAGE", "VIDEO"].includes(headerFormat)) {
        return { error: "Limited Time Offer header must be Image or Video" };
    }
    const handle = header?.example?.header_handle || header?.example?.header_url;
    const sampleMediaUrl = Array.isArray(handle) ? handle[0] : handle;
    if (["IMAGE", "VIDEO"].includes(headerFormat) && !sampleMediaUrl) {
        return { error: "Media header templates require a sample media (header_handle / sample URL)" };
    }
    const samples = bodyComp?.example?.body_text?.[0] || [];
    return {
        components: buildLimitedTimeOfferComponents({
            headerType: headerFormat,
            sampleMediaUrl,
            bodyText: bodyComp.text,
            samples: Array.isArray(samples) ? samples : [],
            offerText,
            couponCode,
            ctaUrl,
            ctaLabel,
        }),
        // false = MSG91 keeps the link exactly as typed. true makes MSG91 swap it for its own short link,
        // and then MSG91 fails to build that short link when the message is sent.
        button_url: false,
    };
}

function validateTemplateCreateBody(body) {
    const name = normalizeTemplateName(body?.template_name);
    if (!name) {
        return { error: "Give the template a name" };
    }
    if (name.length > 512 || !TEMPLATE_NAME_RE.test(name)) {
        return { error: "template_name must be lowercase letters, numbers, and underscores only" };
    }
    const language = String(body?.language || "en").trim();
    const bodyTextForCheck = (Array.isArray(body?.components) ? body.components : []).find(
        (c) => String(c?.type || "").toUpperCase() === "BODY",
    )?.text;
    const categoryCheck = checkCategory(body?.category, body?.subtype, bodyTextForCheck);
    if (categoryCheck.error) {
        return { error: categoryCheck.error };
    }
    const category = categoryCheck.category;
    const subtype = String(body?.subtype || "custom").toLowerCase();
    const typed = validateTypedComponents(subtype, body?.components);
    if (typed.handled && !typed.error) {
        // same message rules as every template (no blank at the start/end, numbered blanks)
        const bodyOnly = (body.components || []).filter((c) => String(c?.type || "").toUpperCase() === "BODY");
        const bodyCheck = validateTemplateComponents({ components: bodyOnly }, { requireMediaSample: false });
        if (bodyCheck.error) typed.error = bodyCheck.error;
    }
    const checked = typed.handled
        ? typed
        : subtype === "limited_time_offer"
          ? validateLimitedTimeOfferBody(body)
          : validateTemplateComponents(body, { requireMediaSample: true });
    if (checked.error) {
        return { error: checked.error };
    }

    return {
        payload: {
            template_name: name,
            language,
            category,
            button_url: checked.button_url,
            components: checked.components,
        },
    };
}

function validateTemplateEditBody(body) {
    const templateId = String(body?.template_id || "").trim();
    if (!templateId) {
        return { error: "template_id is required (from MSG91 Get Templates)" };
    }
    // Edit may keep existing media sample on MSG91; only require sample when media header is newly provided without handle.
    const checked = validateTemplateComponents(body, { requireMediaSample: true });
    if (checked.error) {
        return { error: checked.error };
    }
    return {
        payload: {
            template_id: templateId,
            button_url: checked.button_url,
            components: checked.components,
        },
    };
}

module.exports = {
    TEMPLATE_NAME_RE,
    validateTemplateComponents,
    validateTemplateCreateBody,
    validateTemplateEditBody,
};
