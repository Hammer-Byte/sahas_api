const { executeSQLQueryRaw } = require("../libs/db");
const { logger } = require("sahas_utils");

class CleanupBlockedError extends Error {
    constructor(message) {
        super(message);
        this.name = "CleanupBlockedError";
        this.statusCode = 403;
    }
}

/**
 * CDN cleanup SQL is allowed only when ALLOW_CDN_CLEANUP=true.
 * Default / unset / any other value → refuse (safe for dev/staging).
 */
function assertCdnCleanupAllowed() {
    const allowed = String(process.env.ALLOW_CDN_CLEANUP || "")
        .trim()
        .toLowerCase();

    if (allowed !== "true") {
        throw new CleanupBlockedError(
            'Cleanup refused: set ALLOW_CDN_CLEANUP=true to enable CDN cleanup on this environment',
        );
    }
}

/**
 * Columns that store full CDN URLs.
 * Excludes CHAPTER_MEDIA.external_url and CONTENT_PUBLISH_RUNS (by design).
 */
const CDN_URL_SELECTS = [
    "SELECT cdn_url AS url FROM CHAPTER_MEDIA WHERE cdn_url IS NOT NULL AND cdn_url != ''",
    "SELECT test_questions_pool AS url FROM SUBJECT_CHAPTERS WHERE test_questions_pool IS NOT NULL AND test_questions_pool != ''",
    "SELECT image AS url FROM USERS WHERE image IS NOT NULL AND image != ''",
    "SELECT image AS url FROM COURSES WHERE image IS NOT NULL AND image != ''",
    "SELECT image AS url FROM COURSE_CATEGORIES WHERE image IS NOT NULL AND image != ''",
    "SELECT image AS url FROM ENROLLMENT_TRANSACTIONS WHERE image IS NOT NULL AND image != ''",
    "SELECT invoice AS url FROM ENROLLMENT_TRANSACTIONS WHERE invoice IS NOT NULL AND invoice != ''",
    "SELECT media_url AS url FROM EXAM_QUESTIONS WHERE media_url IS NOT NULL AND media_url != ''",
    "SELECT identity AS url FROM EXAM_CANDIDATURE WHERE identity IS NOT NULL AND identity != ''",
    "SELECT selfie AS url FROM EXAM_CANDIDATURE WHERE selfie IS NOT NULL AND selfie != ''",
    "SELECT media_url AS url FROM STREAM_SELECTION_QUESTIONS WHERE media_url IS NOT NULL AND media_url != ''",
    "SELECT report_url AS url FROM STREAM_SELECTION_TESTS WHERE report_url IS NOT NULL AND report_url != ''",
    "SELECT attachment AS url FROM GLOBAL_NOTES WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT attachment AS url FROM COUNSELING_NOTES WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT attachment AS url FROM BATCH_GLOBAL_NOTE_HISTORY WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT attachment AS url FROM USER_TASKS WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT attachment AS url FROM USER_TASK_COMMENTS WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT attachment AS url FROM NOTIFICATION_ATTACHMENTS WHERE attachment IS NOT NULL AND attachment != ''",
    "SELECT image_url AS url FROM CALENDAR_MONTH_IMAGES WHERE image_url IS NOT NULL AND image_url != ''",
    "SELECT file_path AS url FROM BATCH_TEST_PAPERS WHERE file_path IS NOT NULL AND file_path != ''",
    "SELECT source AS url FROM COURSE_CAROUSEL WHERE source IS NOT NULL AND source != ''",
    "SELECT source AS url FROM DASHBOARD_CAROUSEL_ITEMS WHERE source IS NOT NULL AND source != ''",
    "SELECT content AS url FROM COURSE_DIALOG_CONTENTS WHERE content IS NOT NULL AND content != ''",
    "SELECT content AS url FROM EXAM_DIALOG_CONTENTS WHERE content IS NOT NULL AND content != ''",
    "SELECT content AS url FROM DASHBOARD_DIALOG_CONTENTS WHERE content IS NOT NULL AND content != ''",
    "SELECT content AS url FROM SELF_TEST_DIALOG_CONTENTS WHERE content IS NOT NULL AND content != ''",
    "SELECT site_logo AS url FROM WEBSITE_SETTINGS WHERE site_logo IS NOT NULL AND site_logo != ''",
    "SELECT header_logo AS url FROM WEBSITE_SETTINGS WHERE header_logo IS NOT NULL AND header_logo != ''",
    "SELECT hero_image AS url FROM WEBSITE_PAGE_HOME WHERE hero_image IS NOT NULL AND hero_image != ''",
    "SELECT about_image AS url FROM WEBSITE_PAGE_HOME WHERE about_image IS NOT NULL AND about_image != ''",
    "SELECT founder_image AS url FROM WEBSITE_PAGE_HOME WHERE founder_image IS NOT NULL AND founder_image != ''",
    "SELECT app_image AS url FROM WEBSITE_PAGE_HOME WHERE app_image IS NOT NULL AND app_image != ''",
    "SELECT image AS url FROM WEBSITE_PAGE_ABOUT WHERE image IS NOT NULL AND image != ''",
    "SELECT online_image AS url FROM WEBSITE_PAGE_ABOUT WHERE online_image IS NOT NULL AND online_image != ''",
    "SELECT og_image AS url FROM WEBSITE_SEO WHERE og_image IS NOT NULL AND og_image != ''",
    "SELECT image AS url FROM WEBSITE_COURSES WHERE image IS NOT NULL AND image != ''",
    "SELECT brochure_url AS url FROM WEBSITE_COURSES WHERE brochure_url IS NOT NULL AND brochure_url != ''",
    "SELECT image AS url FROM WEBSITE_FACILITIES WHERE image IS NOT NULL AND image != ''",
    "SELECT image AS url FROM WEBSITE_NOTIFICATIONS WHERE image IS NOT NULL AND image != ''",
    "SELECT thumbnail AS url FROM WEBSITE_NOTIFICATIONS WHERE thumbnail IS NOT NULL AND thumbnail != ''",
    "SELECT pdf_url AS url FROM WEBSITE_NOTIFICATIONS WHERE pdf_url IS NOT NULL AND pdf_url != ''",
    "SELECT video_url AS url FROM WEBSITE_NOTIFICATIONS WHERE video_url IS NOT NULL AND video_url != ''",
    "SELECT video_thumbnail AS url FROM WEBSITE_NOTIFICATIONS WHERE video_thumbnail IS NOT NULL AND video_thumbnail != ''",
    "SELECT url AS url FROM WEBSITE_NOTIFICATION_IMAGES WHERE url IS NOT NULL AND url != ''",
    "SELECT url AS url FROM WEBSITE_NOTIFICATION_FILES WHERE url IS NOT NULL AND url != ''",
    "SELECT image AS url FROM WEBSITE_TESTIMONIALS WHERE image IS NOT NULL AND image != ''",
    "SELECT media_url AS url FROM WEBSITE_TESTIMONIALS WHERE media_url IS NOT NULL AND media_url != ''",
    "SELECT image AS url FROM WEBSITE_HOME_GALLERY_TILES WHERE image IS NOT NULL AND image != ''",
    "SELECT file_url AS url FROM WEBSITE_HOME_BROCHURE_CARDS WHERE file_url IS NOT NULL AND file_url != ''",
    "SELECT cover_image AS url FROM WEBSITE_GALLERY_CATEGORIES WHERE cover_image IS NOT NULL AND cover_image != ''",
    "SELECT cover_image AS url FROM WEBSITE_GALLERY_ALBUMS WHERE cover_image IS NOT NULL AND cover_image != ''",
    "SELECT person_image AS url FROM WEBSITE_GALLERY_ALBUMS WHERE person_image IS NOT NULL AND person_image != ''",
    "SELECT url AS url FROM WEBSITE_GALLERY_MEDIA WHERE url IS NOT NULL AND url != ''",
    "SELECT thumbnail AS url FROM WEBSITE_GALLERY_MEDIA WHERE thumbnail IS NOT NULL AND thumbnail != ''",
    "SELECT file_url AS url FROM WEBSITE_BROCHURES WHERE file_url IS NOT NULL AND file_url != ''",
    "SELECT course_image AS url FROM WEBSITE_BROCHURES WHERE course_image IS NOT NULL AND course_image != ''",
    "SELECT cover_image AS url FROM WEBSITE_BROCHURES WHERE cover_image IS NOT NULL AND cover_image != ''",
];

async function getAllReferencedCdnUrls() {
    assertCdnCleanupAllowed();

    const sql = CDN_URL_SELECTS.join(" UNION ALL ");
    try {
        const rows = await executeSQLQueryRaw(sql);
        return (rows || []).map((row) => row.url).filter(Boolean);
    } catch (error) {
        logger.error(`getAllReferencedCdnUrls: ${error}`);
        throw error;
    }
}

/**
 * @param {string[]} filenames
 * @returns {Promise<Array<{ file: string, delete: boolean }>>}
 */
async function buildMediaCleanupDecisions(filenames) {
    const urls = await getAllReferencedCdnUrls();
    return filenames.map((file) => {
        const referenced = urls.some((url) => typeof url === "string" && url.includes(file));
        return { file, delete: !referenced };
    });
}

module.exports = { buildMediaCleanupDecisions, assertCdnCleanupAllowed, CleanupBlockedError };
