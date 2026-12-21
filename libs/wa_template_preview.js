function fillTemplateText(text, samples = []) {
    return String(text || "").replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, index) => {
        const value = samples[Number(index) - 1];
        return value == null || value === "" ? `{{${index}}}` : String(value);
    });
}

function buildLimitedTimeOfferComponents({
    headerType = "NONE",
    sampleMediaUrl = null,
    bodyText,
    samples = [],
    offerText,
    couponCode,
    ctaUrl,
    ctaLabel,
}) {
    const components = [];
    const format = String(headerType || "NONE").toUpperCase();
    if (["IMAGE", "VIDEO"].includes(format) && sampleMediaUrl) {
        components.push({
            type: "HEADER",
            format,
            example: { header_handle: [sampleMediaUrl] },
        });
    }
    components.push({
        type: "LIMITED_TIME_OFFER",
        limited_time_offer: {
            text: String(offerText || "").trim(),
            has_expiration: true,
        },
    });
    components.push({
        type: "BODY",
        text: String(bodyText || "").trim(),
        example: { body_text: [samples.length ? samples : [""]] },
    });
    components.push({
        type: "BUTTONS",
        buttons: [
            { type: "COPY_CODE", example: String(couponCode || "").trim() },
            { type: "URL", text: String(ctaLabel || "Visit").trim(), url: String(ctaUrl || "").trim() },
        ],
    });
    return components;
}

function templateHasCopyCode(components = []) {
    const buttons = (components || []).find((item) => String(item?.type || "").toUpperCase() === "BUTTONS");
    return Array.isArray(buttons?.buttons)
        ? buttons.buttons.some((button) => String(button?.type || "").toUpperCase() === "COPY_CODE")
        : false;
}

module.exports = {
    fillTemplateText,
    buildLimitedTimeOfferComponents,
    templateHasCopyCode,
};
