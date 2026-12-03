const {
    getStudentBatchTestsByUserId,
    getStudentBatchTestById,
    getBatchTestPapers,
    getBatchTestStudentSupplement,
    addBatchTestStudentSupplement,
} = require("../db/batch_tests");

function normalizeTimePart(time, fallback) {
    if (!time) return fallback;
    const raw = String(time).trim();
    if (/^\d{2}:\d{2}$/.test(raw)) return `${raw}:00`;
    if (/^\d{2}:\d{2}:\d{2}$/.test(raw)) return raw;
    return fallback;
}

function getTestStartMs(test) {
    if (!test?.test_date) return NaN;
    const time = normalizeTimePart(test.start_time, "00:00:00");
    return Date.parse(`${test.test_date}T${time}+05:30`);
}

function getTestEndMs(test) {
    if (!test?.test_date) return NaN;
    const time = normalizeTimePart(test.end_time, "23:59:59");
    return Date.parse(`${test.test_date}T${time}+05:30`);
}

function isTestOver(test, now = Date.now()) {
    const end = getTestEndMs(test);
    return Number.isFinite(end) && now > end;
}

function isTestStarted(test, now = Date.now()) {
    const start = getTestStartMs(test);
    if (!Number.isFinite(start)) return true;
    return now >= start;
}

function deriveListStatus(test, now = Date.now()) {
    const attendance = String(test.attendance_status || "").toUpperCase();
    const resultTitle = String(test.result_status_title || "").toLowerCase();
    if (attendance === "ABSENT" || resultTitle === "absent") {
        return "absent";
    }
    if (!isTestOver(test, now)) {
        return "upcoming";
    }
    return "past";
}

function formatMarksDisplay(test) {
    if (test.marks_obtained == null || test.total_marks == null) {
        return null;
    }
    const marks = Number(test.marks_obtained);
    const total = Number(test.total_marks);
    if (!Number.isFinite(marks) || !Number.isFinite(total)) {
        return null;
    }
    return `${Number.isInteger(marks) ? marks : Number(marks.toFixed(2))}/${total}`;
}

function buildMyRecord(test) {
    return {
        attendance_status: test.attendance_status || null,
        marks_obtained: test.marks_obtained != null ? Number(test.marks_obtained) : null,
        marks_display: formatMarksDisplay(test),
        result_status_id: test.result_status_id != null ? Number(test.result_status_id) : null,
        result_status_title: test.result_status_title || null,
        result_status_color: test.result_status_color || null,
        comment: test.record_comment || null,
    };
}

function buildStudentTestListItem(test, now = Date.now()) {
    const list_status = deriveListStatus(test, now);
    return {
        id: test.id,
        batch_id: test.batch_id,
        batch_title: test.batch_title,
        subject_id: test.subject_id,
        subject_title: test.subject_title,
        test_date: test.test_date,
        start_time: test.start_time,
        end_time: test.end_time,
        total_marks: test.total_marks,
        passing_marks: test.passing_marks,
        list_status,
        my_record: buildMyRecord(test),
        has_supplement: !!test.supplement_file_url,
        papers: {
            PAPER: Number(test.has_paper) > 0,
            SOLUTION: Number(test.has_solution) > 0,
            TOPPERS: Number(test.has_toppers) > 0,
        },
    };
}

async function buildStudentTestDetail(test) {
    const papers = await getBatchTestPapers({ test_id: test.id });
    const list_status = deriveListStatus(test);
    const testEnded = isTestOver(test);

    return {
        id: test.id,
        batch_id: test.batch_id,
        batch_title: test.batch_title,
        subject_id: test.subject_id,
        subject_title: test.subject_title,
        test_date: test.test_date,
        start_time: test.start_time,
        end_time: test.end_time,
        total_marks: test.total_marks,
        passing_marks: test.passing_marks,
        comment: test.comment,
        paper_style_url: test.paper_style_url,
        paper_style_description: test.paper_style_description,
        imp_topics_url: test.imp_topics_url,
        list_status,
        test_ended: testEnded,
        test_started: isTestStarted(test),
        my_record: buildMyRecord(test),
        papers: (papers || []).map((paper) => ({
            paper_type: paper.paper_type,
            file_path: paper.file_path,
        })),
        my_supplement: test.supplement_file_url
            ? {
                  file_url: test.supplement_file_url,
                  uploaded_on: test.supplement_uploaded_on,
                  locked: true,
              }
            : null,
        can_upload_supplement:
            testEnded &&
            String(test.attendance_status || "").toUpperCase() !== "ABSENT" &&
            String(test.result_status_title || "").toLowerCase() !== "absent" &&
            !test.supplement_file_url,
    };
}

async function listStudentBatchTests({ user_id, filter = "all" }) {
    const now = Date.now();
    const rows = await getStudentBatchTestsByUserId({ user_id });
    const items = (rows || []).map((row) => buildStudentTestListItem(row, now));
    const normalized = String(filter || "all").toLowerCase();
    const filtered =
        normalized === "upcoming" || normalized === "past" || normalized === "absent"
            ? items.filter((item) => item.list_status === normalized)
            : items;

    filtered.sort((a, b) => {
        const rank = { upcoming: 0, past: 1, absent: 2 };
        const ra = rank[a.list_status] ?? 3;
        const rb = rank[b.list_status] ?? 3;
        if (ra !== rb) return ra - rb;
        return String(b.test_date || "").localeCompare(String(a.test_date || ""));
    });

    return filtered;
}

async function getStudentBatchTestDetail({ user_id, test_id }) {
    const test = await getStudentBatchTestById({ test_id, user_id });
    if (!test) {
        return null;
    }
    return buildStudentTestDetail(test);
}

async function createStudentBatchTestSupplement({ user_id, test_id, file_url }) {
    const test = await getStudentBatchTestById({ test_id, user_id });
    if (!test) {
        return { status: 404, error: "Test Not Found" };
    }
    if (!isTestOver(test)) {
        return { status: 403, error: "Supplement Upload Available After Test Ends" };
    }

    const attendance = String(test.attendance_status || "").toUpperCase();
    const resultTitle = String(test.result_status_title || "").toLowerCase();
    if (attendance === "ABSENT" || resultTitle === "absent") {
        return { status: 403, error: "Absent Students Cannot Upload Supplement" };
    }

    const existing = await getBatchTestStudentSupplement({ test_id, user_id });
    if (existing) {
        return { status: 409, error: "Supplement Already Uploaded And Locked" };
    }

    if (!file_url) {
        return { status: 400, error: "Missing file_url" };
    }

    const id = await addBatchTestStudentSupplement({
        test_id,
        user_id,
        file_url,
        uploaded_by: user_id,
    });
    if (!id) {
        return { status: 400, error: "Failed To Save Supplement" };
    }

    const refreshed = await getStudentBatchTestById({ test_id, user_id });
    return { status: 201, data: await buildStudentTestDetail(refreshed) };
}

module.exports = {
    listStudentBatchTests,
    getStudentBatchTestDetail,
    createStudentBatchTestSupplement,
};
