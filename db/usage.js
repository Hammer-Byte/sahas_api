const { executeSQLQueryParameterized, withTransaction } = require("../libs/db");
const { logger } = require("sahas_utils");
const { formatAppDateTime } = require("../utils");
const { mergeRanges, coveredLength } = require("../libs/usage_rules");
const { USAGE_MAX_SITTINGS } = require("../constants");
const { getUserActivitiesByUserIdBetween } = require("./user_activities");

function getUserIdByActiveToken(token) {
    return executeSQLQueryParameterized(
        `SELECT USERS.id FROM AUTHENTICATION_TOKENS
         INNER JOIN USERS ON AUTHENTICATION_TOKENS.user_id = USERS.id
         WHERE AUTHENTICATION_TOKENS.token = ? AND AUTHENTICATION_TOKENS.active = TRUE AND USERS.active = TRUE`,
        [token],
    ).then((rows) => (rows.length ? rows[0].id : null));
}

function getMediaDetails(execute, mediaId) {
    return execute(
        `SELECT CHAPTER_MEDIA.title, CHAPTER_MEDIA.type, SUBJECT_CHAPTERS.title AS chapter_title, SUBJECTS.title AS subject_title
         FROM CHAPTER_MEDIA
         LEFT JOIN SUBJECT_CHAPTERS ON CHAPTER_MEDIA.chapter_id = SUBJECT_CHAPTERS.id
         LEFT JOIN SUBJECTS ON SUBJECT_CHAPTERS.subject_id = SUBJECTS.id
         WHERE CHAPTER_MEDIA.id = ?`,
        [mediaId],
    ).then((rows) => rows[0] || null);
}

// Course pages carry ids in the address; the names make the history readable.
function getPageDetails(execute, path) {
    const id = (name) => Number(new RegExp(`/${name}/(\\d+)`).exec(path || "")?.[1]) || 0;
    const [course_id, subject_id, chapter_id] = [id("courses"), id("subjects"), id("chapters")];
    if (!course_id && !subject_id && !chapter_id) return null;

    return execute(
        `SELECT (SELECT title FROM COURSES WHERE id = ?) AS title,
                (SELECT title FROM SUBJECTS WHERE id = ?) AS subject_title,
                (SELECT title FROM SUBJECT_CHAPTERS WHERE id = ?) AS chapter_title`,
        [course_id, subject_id, chapter_id],
    ).then((rows) => rows[0] || null);
}

// The subject and chapters of a self test, so its history says which test it was.
function getSelfTestDetails(execute, subjectId, chapterIds = []) {
    const chapters = chapterIds.length
        ? `(SELECT GROUP_CONCAT(title ORDER BY view_index, id SEPARATOR ', ') FROM SUBJECT_CHAPTERS
            WHERE subject_id = ? AND id IN (${chapterIds.map(() => "?").join(",")}))`
        : "NULL";

    return execute(`SELECT title AS subject_title, ${chapters} AS chapter_title FROM SUBJECTS WHERE id = ?`, [
        ...(chapterIds.length ? [subjectId, ...chapterIds] : []),
        subjectId,
    ]).then((rows) => (rows[0] ? { ...rows[0], chapter_title: rows[0].chapter_title?.slice(0, 128) } : null));
}

function getContextDetails(execute, context) {
    if (context.entity_type === "MEDIA") return getMediaDetails(execute, context.entity_id);
    if (context.entity_type === "SELF_TEST") return getSelfTestDetails(execute, context.entity_id, context.chapter_ids);
    return getPageDetails(execute, context.path);
}

// Creates or extends one session row and adds the same seconds to the daily totals.
function saveSegment({ session_id, user_id, context, device, opened_from, started_at, ended_at, days }) {
    const sum = (key) => days.reduce((total, day) => total + day[key], 0);

    return withTransaction(async (execute) => {
        let id = session_id;
        if (!id) {
            const details = await getContextDetails(execute, context);
            const result = await execute(
                `INSERT INTO USAGE_SESSIONS
                    (user_id, module, entity_type, entity_id, title, chapter_title, subject_title, path, device, opened_from,
                     active_sec, watch_sec, idle_sec, started_at, ended_at)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
                [
                    user_id,
                    context.module,
                    context.entity_type,
                    context.entity_id,
                    details?.title ?? null,
                    details?.chapter_title ?? null,
                    details?.subject_title ?? null,
                    context.path || null,
                    device,
                    opened_from,
                    sum("active_sec"),
                    sum("watch_sec"),
                    sum("idle_sec"),
                    formatAppDateTime(new Date(started_at)),
                    formatAppDateTime(new Date(ended_at)),
                ],
            );
            id = result.insertId;
        } else {
            await execute(
                `UPDATE USAGE_SESSIONS SET active_sec = active_sec + ?, watch_sec = watch_sec + ?, idle_sec = idle_sec + ?, ended_at = ?
                 WHERE id = ?`,
                [sum("active_sec"), sum("watch_sec"), sum("idle_sec"), formatAppDateTime(new Date(ended_at)), id],
            );
        }

        for (const day of days) {
            await execute(
                `INSERT INTO USAGE_DAILY (user_id, usage_date, module, entity_type, entity_id, active_sec, watch_sec, idle_sec)
                 VALUES (?,?,?,?,?,?,?,?)
                 ON DUPLICATE KEY UPDATE active_sec = active_sec + ?, watch_sec = watch_sec + ?, idle_sec = idle_sec + ?`,
                [
                    user_id,
                    day.date,
                    context.module,
                    context.entity_type || "",
                    context.entity_id || 0,
                    day.active_sec,
                    day.watch_sec,
                    day.idle_sec,
                    day.active_sec,
                    day.watch_sec,
                    day.idle_sec,
                ],
            );
        }
        return id;
    });
}

// Adds newly watched video ranges (or PDF pages) to what the user had already covered.
function saveProgress({ user_id, media_id, ranges, total, position }) {
    return withTransaction(async (execute) => {
        const media = await getMediaDetails(execute, media_id);
        if (!media) return;

        // Make sure the row exists, then lock it while the ranges are merged.
        await execute(
            `INSERT IGNORE INTO USAGE_MEDIA_PROGRESS (user_id, media_id, media_type, title, chapter_title, subject_title, watched_ranges, updated_at)
             VALUES (?,?,?,?,?,?,?,?)`,
            [user_id, media_id, media.type, media.title, media.chapter_title, media.subject_title, "[]", formatAppDateTime()],
        );
        const [row] = await execute(`SELECT * FROM USAGE_MEDIA_PROGRESS WHERE user_id = ? AND media_id = ? FOR UPDATE`, [user_id, media_id]);

        const length = total || row.total_length;
        const merged = mergeRanges([...JSON.parse(row.watched_ranges || "[]"), ...ranges], length);

        await execute(
            `UPDATE USAGE_MEDIA_PROGRESS SET title = ?, chapter_title = ?, subject_title = ?, watched_ranges = ?, covered_length = ?,
                    total_length = ?, last_position = ?, updated_at = ?
             WHERE id = ?`,
            [
                media.title,
                media.chapter_title,
                media.subject_title,
                JSON.stringify(merged),
                coveredLength(merged),
                length,
                position,
                formatAppDateTime(),
                row.id,
            ],
        );
    });
}

const SUMS = "CAST(SUM(active_sec) AS UNSIGNED) AS active_sec, CAST(SUM(watch_sec) AS UNSIGNED) AS watch_sec, CAST(SUM(idle_sec) AS UNSIGNED) AS idle_sec";

function getDailyTotals({ user_id, from, to }) {
    return executeSQLQueryParameterized(
        `SELECT usage_date, ${SUMS} FROM USAGE_DAILY WHERE user_id = ? AND usage_date BETWEEN ? AND ? GROUP BY usage_date ORDER BY usage_date`,
        [user_id, from, to],
    ).catch((error) => {
        logger.error(`getDailyTotals: ${error}`);
        return [];
    });
}

function getModuleTotals({ user_id, from, to }) {
    return executeSQLQueryParameterized(
        `SELECT module, ${SUMS} FROM USAGE_DAILY WHERE user_id = ? AND usage_date BETWEEN ? AND ? GROUP BY module ORDER BY SUM(active_sec) DESC`,
        [user_id, from, to],
    ).catch((error) => {
        logger.error(`getModuleTotals: ${error}`);
        return [];
    });
}

// Titles come from the progress row or the latest session, so deleted media keep their names.
function getMediaTotals({ user_id, from, to }) {
    return executeSQLQueryParameterized(
        `SELECT totals.media_id, totals.module, totals.active_sec, totals.watch_sec, totals.idle_sec, totals.last_date,
                COALESCE(progress.title, latest.title) AS title,
                COALESCE(progress.chapter_title, latest.chapter_title) AS chapter_title,
                COALESCE(progress.subject_title, latest.subject_title) AS subject_title,
                progress.covered_length, progress.total_length
         FROM (SELECT entity_id AS media_id, module, ${SUMS}, MAX(usage_date) AS last_date
               FROM USAGE_DAILY
               WHERE user_id = ? AND entity_type = 'MEDIA' AND usage_date BETWEEN ? AND ?
               GROUP BY entity_id, module) AS totals
         LEFT JOIN USAGE_MEDIA_PROGRESS progress ON progress.user_id = ? AND progress.media_id = totals.media_id
         LEFT JOIN USAGE_SESSIONS latest ON latest.id = (
              SELECT MAX(id) FROM USAGE_SESSIONS WHERE user_id = ? AND entity_type = 'MEDIA' AND entity_id = totals.media_id)
         ORDER BY totals.last_date DESC, totals.watch_sec DESC`,
        [user_id, from, to, user_id, user_id],
    ).catch((error) => {
        logger.error(`getMediaTotals: ${error}`);
        return [];
    });
}

function getSessions({ user_id, from, to, limit, offset }) {
    return executeSQLQueryParameterized(
        `SELECT id, module, entity_type, entity_id, title, chapter_title, subject_title, path, device, opened_from,
                active_sec, watch_sec, idle_sec, started_at, ended_at
         FROM USAGE_SESSIONS
         WHERE user_id = ? AND started_at >= ? AND started_at <= ?
         ORDER BY started_at DESC, id DESC
         LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
        [user_id, `${from} 00:00:00`, `${to} 23:59:59`],
    ).catch((error) => {
        logger.error(`getSessions: ${error}`);
        return [];
    });
}

function getSessionsCount({ user_id, from, to }) {
    return executeSQLQueryParameterized(`SELECT COUNT(*) AS total FROM USAGE_SESSIONS WHERE user_id = ? AND started_at >= ? AND started_at <= ?`, [
        user_id,
        `${from} 00:00:00`,
        `${to} 23:59:59`,
    ])
        .then((rows) => rows[0].total)
        .catch((error) => {
            logger.error(`getSessionsCount: ${error}`);
            return 0;
        });
}

// A self test sitting is time on the question screen, not on choosing a test or reading its result.
const SELF_TEST_SITTING = "module = 'SELF_TEST' AND path LIKE '%/appear'";

// Every video, audio, PDF and self test sitting with its start and end time, newest first.
function getSittings({ user_id, from, to }) {
    return executeSQLQueryParameterized(
        `SELECT id, module, entity_type, entity_id, title, chapter_title, subject_title, path, opened_from,
                active_sec, watch_sec, idle_sec, started_at, ended_at
         FROM USAGE_SESSIONS
         WHERE user_id = ? AND started_at >= ? AND started_at <= ?
               AND (module IN ('VIDEO_LECTURE', 'AUDIO', 'PDF') OR (${SELF_TEST_SITTING}))
         ORDER BY started_at DESC, id DESC
         LIMIT ${Number(USAGE_MAX_SITTINGS)}`,
        [user_id, `${from} 00:00:00`, `${to} 23:59:59`],
    ).catch((error) => {
        logger.error(`getSittings: ${error}`);
        return [];
    });
}

// Counted in the database, so it stays right when the sitting list is cut off.
function getSelfTestTotals({ user_id, from, to }) {
    return executeSQLQueryParameterized(
        `SELECT COUNT(*) AS sittings, CAST(COALESCE(SUM(active_sec), 0) AS UNSIGNED) AS active_sec
         FROM USAGE_SESSIONS
         WHERE user_id = ? AND started_at >= ? AND started_at <= ? AND ${SELF_TEST_SITTING}`,
        [user_id, `${from} 00:00:00`, `${to} 23:59:59`],
    )
        .then((rows) => rows[0])
        .catch((error) => {
            logger.error(`getSelfTestTotals: ${error}`);
            return { sittings: 0, active_sec: 0 };
        });
}

// Which users an overview covers: everyone, one batch, one role, or both.
function audience({ batch_id, role_id }, column) {
    const where = [];
    const parameters = [];
    if (batch_id) {
        where.push(`${column} IN (SELECT user_id FROM BATCH_USERS WHERE batch_id = ? AND is_left = FALSE)`);
        parameters.push(batch_id);
    }
    if (role_id) {
        where.push(`${column} IN (SELECT user_id FROM USER_ROLES WHERE role_id = ?)`);
        parameters.push(role_id);
    }
    return { where, parameters };
}

// Time per module across the chosen users.
function getModuleUsage({ from, to, batch_id, role_id }) {
    const { where, parameters } = audience({ batch_id, role_id }, "user_id");
    return executeSQLQueryParameterized(
        `SELECT module, COUNT(DISTINCT user_id) AS users, ${SUMS} FROM USAGE_DAILY
         WHERE ${["usage_date BETWEEN ? AND ?", ...where].join(" AND ")}
         GROUP BY module ORDER BY SUM(active_sec) DESC`,
        [from, to, ...parameters],
    ).catch((error) => {
        logger.error(`getModuleUsage: ${error}`);
        return [];
    });
}

// Totals per user. With a batch or role, members who never opened Sahas are listed too.
// `unused` lists only those who did not open it in these dates.
function overviewQuery({ from, to, batch_id, role_id, unused, search }) {
    const { where, parameters } = audience({ batch_id, role_id }, "USERS.id");
    const join = batch_id || role_id || unused ? "LEFT JOIN" : "INNER JOIN";
    if (unused) where.push("totals.user_id IS NULL", "USERS.active = TRUE");
    if (search) {
        where.push("(USERS.full_name LIKE ? OR USERS.email LIKE ? OR USERS.phone LIKE ?)");
        // % and _ typed in the search box are ordinary characters.
        const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
        parameters.push(like, like, like);
    }

    return {
        from: `FROM USERS
         ${join} (SELECT user_id, ${SUMS}, COUNT(DISTINCT usage_date) AS days, MAX(usage_date) AS last_date
                  FROM USAGE_DAILY WHERE usage_date BETWEEN ? AND ? GROUP BY user_id) AS totals ON totals.user_id = USERS.id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
        parameters: [from, to, ...parameters],
    };
}

function getOverview({ limit, offset, ...filter }) {
    const query = overviewQuery(filter);
    return executeSQLQueryParameterized(
        `SELECT USERS.id AS user_id, USERS.full_name, USERS.phone,
                totals.active_sec, totals.watch_sec, totals.idle_sec, totals.days, totals.last_date
         ${query.from}
         ORDER BY totals.active_sec DESC, USERS.full_name, USERS.id
         LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
        query.parameters,
    ).catch((error) => {
        logger.error(`getOverview: ${error}`);
        return [];
    });
}

function getOverviewCount(filter) {
    const query = overviewQuery(filter);
    return executeSQLQueryParameterized(`SELECT COUNT(*) AS total ${query.from}`, query.parameters).then((rows) => rows[0].total)
        .catch((error) => {
            logger.error(`getOverviewCount: ${error}`);
            return 0;
        });
}

// Actions Sahas already records, such as "Signed in" or "Started exam".
function getActions({ user_id, from, to }) {
    return getUserActivitiesByUserIdBetween({ user_id, day_start: `${from} 00:00:00`, day_end: `${to} 23:59:59` }).then((rows) => rows.slice(0, 500));
}

module.exports = {
    getUserIdByActiveToken,
    saveSegment,
    saveProgress,
    getDailyTotals,
    getModuleTotals,
    getMediaTotals,
    getSessions,
    getSessionsCount,
    getSittings,
    getSelfTestTotals,
    getOverview,
    getOverviewCount,
    getModuleUsage,
    getActions,
};
