const { requestService, logger } = require("sahas_utils");
const { getBodyVariableCount, getHeaderFormat } = require("./msg91_whatsapp");

const WA_SEND_CHUNK_SIZE = 100;

async function postWhatsAppMailer({ body, startMessage }) {
    let responseCode = 500;
    let responseBody = null;
    await requestService({
        requestServiceName: process.env.SERVICE_MAILER,
        requestPath: "/whatsapp/send",
        onRequestStart: () => logger.info(startMessage),
        requestMethod: "POST",
        parseResponseBody: true,
        requestPostBody: body,
        onResponseReceieved: (parsed, code) => {
            responseCode = code;
            responseBody = parsed;
        },
        onRequestFailure: (error) => {
            logger.error(`${startMessage} - ${error}`);
            responseCode = 500;
        },
    });
    return { code: responseCode, body: responseBody };
}

function buildSampleColumnsForTemplate(template) {
    const varCount = template.body_variable_count || getBodyVariableCount(template.components);
    const headerFormat = template.header_format || getHeaderFormat(template.components);
    const columns = ["phone"];
    const exampleRow = { phone: "" };
    for (let i = 1; i <= varCount; i++) {
        columns.push(`var_${i}`);
        exampleRow[`var_${i}`] = "";
    }
    if (["IMAGE", "VIDEO", "DOCUMENT"].includes(String(headerFormat).toUpperCase())) {
        columns.push("media_url");
        exampleRow.media_url = "";
    }
    return { columns, exampleRow, varCount, headerFormat };
}

function buildComponentsForRecipient({
    vars = [],
    media_url = null,
    headerFormat = "NONE",
    sharedMediaUrl = null,
    coupon_code = null,
    offer_expires_ms = null,
}) {
    const components = {};
    vars.forEach((value, index) => {
        components[`body_${index + 1}`] = { type: "text", value: String(value ?? "") };
    });
    const media = media_url || sharedMediaUrl;
    const format = String(headerFormat || "NONE").toUpperCase();
    if (media && ["IMAGE", "VIDEO", "DOCUMENT"].includes(format)) {
        const type = format === "DOCUMENT" ? "document" : format.toLowerCase();
        components.header_1 = { type, value: String(media) };
    }
    if (coupon_code) {
        // MSG91 reads the coupon from a "coupon_code" parameter ("text" is refused)
        components.button_1 = { subtype: "copy_code", type: "coupon_code", value: String(coupon_code) };
    }
    if (offer_expires_ms) {
        components.limited_time_offer = { type: "limited_time_offer", value: offer_expires_ms };
    }
    return components;
}

function chunkArray(items, size) {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) {
        chunks.push(items.slice(i, i + size));
    }
    return chunks;
}

module.exports = {
    WA_SEND_CHUNK_SIZE,
    postWhatsAppMailer,
    buildSampleColumnsForTemplate,
    buildComponentsForRecipient,
    chunkArray,
};
