const libExpress = require("express");
const { requestService, logger } = require("sahas_utils");
const requires_authority = require("../middlewares/requires_authority");
const { AUTHORITIES } = require("../constants");
const { assertCdnCleanupAllowed, CleanupBlockedError } = require("../db/media_cleanup");

const router = libExpress.Router();

function callMedia({ requestPath, requestMethod = "GET" }) {
    return new Promise((resolve, reject) => {
        if (!process.env.SERVICE_MEDIA) {
            return reject(new Error("Missing SERVICE_MEDIA"));
        }
        requestService({
            requestServiceName: process.env.SERVICE_MEDIA,
            requestPath,
            requestMethod,
            onRequestStart: () => logger.info(`CDN proxy → media ${requestMethod} ${requestPath}`),
            onResponseReceieved: (body, status) => resolve({ body, status }),
            onRequestFailure: (error) => reject(error instanceof Error ? error : new Error(String(error))),
        });
    });
}

router.get("/info", requires_authority(AUTHORITIES.USE_DEVELOPER_CORNER), async (req, res) => {
    try {
        const { body, status } = await callMedia({ requestPath: "buckets/info", requestMethod: "GET" });
        return res.status(status || 200).json(body);
    } catch (error) {
        logger.error(`cdn/info: ${error}`);
        return res.status(502).json({ error: error?.message || "Failed to fetch CDN info" });
    }
});

router.post("/cleanup", requires_authority(AUTHORITIES.USE_DEVELOPER_CORNER), async (req, res) => {
    try {
        assertCdnCleanupAllowed();
        const { body, status } = await callMedia({ requestPath: "buckets/cleanup", requestMethod: "POST" });
        return res.status(status || 200).json(body);
    } catch (error) {
        if (error instanceof CleanupBlockedError || error?.name === "CleanupBlockedError") {
            logger.error(`cdn/cleanup blocked: ${error.message}`);
            return res.status(error.statusCode || 403).json({ error: error.message });
        }
        logger.error(`cdn/cleanup: ${error}`);
        return res.status(502).json({ error: error?.message || "Failed to trigger CDN cleanup" });
    }
});

module.exports = router;
