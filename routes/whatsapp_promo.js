const libExpress = require("express");
const { validateRequestBody, logger } = require("sahas_utils");
const { AUTHORITIES } = require("../constants");
const requires_authority = require("../middlewares/requires_authority");
const {
    getWhatsAppTemplates,
    createWhatsAppTemplate,
    editWhatsAppTemplate,
    deleteWhatsAppTemplate,
    getWhatsAppLogs,
    getWhatsAppAnalytics,
    getBodyVariableCount,
    getHeaderFormat,
} = require("../libs/msg91_whatsapp");
const {
    getAllWaContactGroups,
    getWaContactGroupById,
    addWaContactGroup,
    updateWaContactGroupById,
    softDeleteWaContactGroupById,
} = require("../db/wa_contact_groups");
const {
    getWaContactsByGroupId,
    countWaContactsByGroupId,
    getWaContactById,
    addOrReactivateWaContact,
    updateWaContactById,
    getWaContactByGroupAndPhone,
    softDeleteWaContactById,
    getActivePhonesByGroupId,
    getAllActiveWaContactsByGroupId,
} = require("../db/wa_contacts");
const { recordsFromRequestBody, normalizeContactImportRows, normalizeSendImportRows, buildSampleCsv } = require("../libs/wa_contacts_csv");
const { buildXlsxBuffer } = require("../libs/wa_sheet");
const {
    searchUsers,
    listLookupBranches,
    listLookupCourseCategories,
    listLookupBatches,
    listLookupCourses,
    listLookupRoles,
    resolveGroupMembers,
    normalizeAudience,
    snapshotContacts,
} = require("../db/wa_group_sources");
const { templateHasCopyCode } = require("../libs/wa_template_preview");
const { getRejectionHelp } = require("../libs/wa_template_help");
const { buildLanguageCreateBodies } = require("../libs/wa_template_languages");
const { TEMPLATE_NAME_RE, validateTemplateCreateBody, validateTemplateEditBody } = require("../libs/wa_template_validation");
const {
    WA_SEND_CHUNK_SIZE,
    postWhatsAppMailer,
    buildSampleColumnsForTemplate,
    buildComponentsForRecipient,
    chunkArray,
} = require("../libs/wa_send");
const { recordActivity } = require("../libs/activities");
const { toMsg91Mobile } = require("../utils");
const { cleanPhone } = require("../libs/wa_phone");

const router = libExpress.Router();

async function insertSnapshotContacts({ group_id, rows, created_by }) {
    let inserted = 0;
    let skipped_existing = 0;
    for (const row of rows || []) {
        try {
            await addOrReactivateWaContact({
                group_id,
                user_id: row.user_id || null,
                name: row.name || null,
                email: row.email || null,
                phone: row.phone,
                notes: row.notes || null,
                source: row.source || "manual",
                created_by,
            });
            inserted += 1;
        } catch (error) {
            if (error?.code === "DUPLICATE_PHONE") {
                skipped_existing += 1;
            } else {
                throw error;
            }
        }
    }
    return { inserted, skipped_existing };
}

async function sendXlsx(res, filename, columns, rows) {
    const buffer = await buildXlsxBuffer({ columns, rows });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(Buffer.from(buffer));
}

// -------------------- Templates (MSG91 live) --------------------

router.get("/templates", requires_authority(AUTHORITIES.USE_PAGE_WHATSAPP_PROMO), async (req, res) => {
    const {
        template_status,
        template_name,
        template_language,
        search,
        category,
        header_format,
        page_num = 1,
        page_size = 100,
    } = req.query || {};

    const result = await getWhatsAppTemplates({
        template_status: template_status || undefined,
        template_name: template_name || undefined,
        template_language: template_language || undefined,
        page_num,
        page_size,
        pagination: true,
    });

    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: "Failed to fetch WhatsApp templates from MSG91",
            msg91: result.body,
        });
    }

    let templates = result.templates || [];
    if (search) {
        const q = String(search).toLowerCase();
        templates = templates.filter((t) =>
            String(t.name || "")
                .toLowerCase()
                .includes(q),
        );
    }
    if (category) {
        const c = String(category).toLowerCase();
        templates = templates.filter((t) =>
            String(t.category || "")
                .toLowerCase()
                .includes(c),
        );
    }
    if (header_format) {
        const h = String(header_format).toUpperCase();
        templates = templates.filter((t) => String(t.header_format || "NONE").toUpperCase() === h);
    }

    templates = templates.map((t) => ({ ...t, rejection_help: getRejectionHelp(t.rejection_reason) }));

    return res.status(200).json({
        recordsCount: templates.length,
        dataSet: templates,
    });
});

router.get("/templates/:name", requires_authority(AUTHORITIES.USE_PAGE_WHATSAPP_PROMO), async (req, res) => {
    const name = req.params.name;
    const language = req.query.language || req.query.template_language;
    const result = await getWhatsAppTemplates({
        template_name: name,
        template_language: language || undefined,
        pagination: false,
    });
    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: "Failed to fetch template detail",
            msg91: result.body,
        });
    }
    const match =
        (result.templates || []).find((t) => t.name === name && (!language || String(t.language) === String(language))) ||
        (result.templates || [])[0];
    if (!match) {
        return res.status(404).json({ error: "Template not found" });
    }
    return res.status(200).json(match);
});

router.get("/templates/:name/sample-excel", requires_authority(AUTHORITIES.SEND_WHATSAPP_PROMO), async (req, res) => {
    const name = req.params.name;
    const language = req.query.language;
    const result = await getWhatsAppTemplates({
        template_name: name,
        template_language: language || undefined,
        pagination: false,
    });
    if (!result.ok) {
        return res.status(result.status || 500).json({ error: "Failed to load template", msg91: result.body });
    }
    const template =
        (result.templates || []).find((t) => t.name === name && (!language || String(t.language) === String(language))) ||
        (result.templates || []).find((t) => t.name === name && t.status === "approved");

    if (!template) {
        return res.status(404).json({ error: "Template not found" });
    }
    if (template.status !== "approved") {
        return res.status(400).json({ error: "Sample Excel is only available for Approved templates" });
    }

    const { columns, exampleRow } = buildSampleColumnsForTemplate(template);
    if (String(req.query.format || "").toLowerCase() === "csv") {
        const csv = buildSampleCsv({ columns, exampleRow });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="sample_${name}.csv"`);
        return res.status(200).send(csv);
    }
    return sendXlsx(res, `sample_${name}.xlsx`, columns, [exampleRow]);
});

router.post("/templates", requires_authority(AUTHORITIES.MANAGE_WA_TEMPLATES), async (req, res) => {
    // several languages of the same template in one request
    if (Array.isArray(req.body?.languages)) {
        const built = buildLanguageCreateBodies(req.body);
        if (built.error) {
            return res.status(400).json({ error: built.error });
        }
        const payloads = [];
        for (const languageBody of built.bodies) {
            const checkedLanguage = validateTemplateCreateBody(languageBody);
            if (checkedLanguage.error) {
                return res.status(400).json({ error: `${languageBody.language}: ${checkedLanguage.error}` });
            }
            payloads.push(checkedLanguage.payload);
        }
        const created = [];
        for (const payload of payloads) {
            const result = await createWhatsAppTemplate(payload);
            if (!result.ok) {
                // the name was new, so removing it clears the languages already created and the client can retry
                if (created.length) await deleteWhatsAppTemplate({ template_name: payload.template_name });
                return res.status(result.status || 500).json({
                    error: `${payload.language}: ${result.body?.error || "Failed to create WhatsApp template"}`,
                    failed_language: payload.language,
                    rolled_back: created,
                    msg91: result.body,
                });
            }
            created.push(payload.language);
        }
        await recordActivity({ user_id: req.user?.id, key: "CREATE_WA_TEMPLATE", values: { template: payloads[0].template_name } });
        return res.status(201).json({
            ok: true,
            message: "Template submitted for approval",
            template_name: payloads[0].template_name,
            languages: created,
            status: "pending",
        });
    }

    const checked = validateTemplateCreateBody(req.body || {});
    if (checked.error) {
        return res.status(400).json({ error: checked.error });
    }
    const result = await createWhatsAppTemplate(checked.payload);
    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: result.body?.error || "Failed to create WhatsApp template",
            msg91: result.body,
        });
    }
    await recordActivity({ user_id: req.user?.id, key: "CREATE_WA_TEMPLATE", values: { template: checked.payload.template_name } });
    return res.status(201).json({
        ok: true,
        message: "Template submitted for approval",
        msg91: result.body,
        template_name: checked.payload.template_name,
        status: "pending",
    });
});

router.put("/templates/:templateId", requires_authority(AUTHORITIES.MANAGE_WA_TEMPLATES), async (req, res) => {
    const templateId = String(req.params.templateId || "").trim();
    if (!templateId || templateId === "sample-excel") {
        return res.status(400).json({ error: "Invalid template_id" });
    }
    const checked = validateTemplateEditBody({
        ...(req.body || {}),
        template_id: templateId,
    });
    if (checked.error) {
        return res.status(400).json({ error: checked.error });
    }
    const result = await editWhatsAppTemplate(checked.payload);
    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: result.body?.error || "Failed to edit WhatsApp template",
            msg91: result.body,
        });
    }
    return res.status(200).json({
        ok: true,
        message: "Template updated on MSG91 (may return to Pending for Meta re-approval)",
        template_id: checked.payload.template_id,
        msg91: result.body,
    });
});

router.delete("/templates/:name", requires_authority(AUTHORITIES.MANAGE_WA_TEMPLATES), async (req, res) => {
    const name = String(req.params.name || "").trim();
    if (!TEMPLATE_NAME_RE.test(name)) {
        return res.status(400).json({ error: "Invalid template_name" });
    }
    const result = await deleteWhatsAppTemplate({ template_name: name });
    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: "Failed to delete WhatsApp template",
            msg91: result.body,
        });
    }
    await recordActivity({ user_id: req.user?.id, key: "DELETE_WA_TEMPLATE", values: { template: name } });
    return res.status(200).json({
        ok: true,
        message: "Template deleted from MSG91",
        template_name: name,
        msg91: result.body,
    });
});

// -------------------- Contact groups (Sahas DB) --------------------

router.get("/lookups/branches", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (_req, res) =>
    res.status(200).json(await listLookupBranches()),
);

router.get("/lookups/course-categories", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (_req, res) =>
    res.status(200).json(await listLookupCourseCategories()),
);

router.get("/lookups/batches", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) =>
    res.status(200).json(await listLookupBatches({ branch_id: req.query.branch_id })),
);

router.get("/lookups/courses", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) =>
    res.status(200).json(await listLookupCourses({ category_id: req.query.category_id })),
);

router.get("/lookups/roles", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (_req, res) =>
    res.status(200).json(await listLookupRoles()),
);

router.get("/lookups/users", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) =>
    res.status(200).json(await searchUsers({ search: req.query.search, limit: req.query.limit })),
);

router.post("/groups/preview", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const created_from = String(req.body?.created_from || "manual");
    if (created_from === "excel") {
        const fetched = await recordsFromRequestBody(req.body || {});
        if (fetched.error) {
            return res.status(400).json({ error: fetched.error });
        }
        const normalized = normalizeContactImportRows(fetched.rows);
        const contacts = normalized.valid.map((row) => ({ ...row, source: "excel" }));
        return res.status(200).json({
            found: (fetched.rows || []).length,
            will_save: contacts.length,
            skipped_missing: 0,
            skipped_invalid: normalized.skipped_invalid,
            skipped_duplicate: normalized.skipped_duplicate,
            invalid_rows: normalized.invalid_rows,
            duplicate_rows: normalized.duplicate_rows,
            no_name: normalized.no_name,
            no_email: normalized.no_email,
            sample: contacts.slice(0, 8),
            contacts,
        });
    }
    const resolved = await resolveGroupMembers(req.body || {});
    return res.status(200).json({
        found: resolved.found,
        will_save: resolved.will_save,
        skipped_missing: resolved.skipped_missing,
        skipped_invalid: resolved.skipped_invalid,
        skipped_duplicate: resolved.skipped_duplicate,
        invalid_rows: resolved.invalid_rows,
        sample: resolved.sample,
        breakdown: resolved.breakdown,
        contacts: resolved.valid,
    });
});

router.get("/groups/sample-excel", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    if (String(req.query.format || "").toLowerCase() === "csv") {
        const csv = buildSampleCsv({
            columns: ["name", "phone", "email", "notes"],
            exampleRow: { name: "", phone: "", email: "", notes: "" },
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="sample_contact_group.csv"');
        return res.status(200).send(csv);
    }
    return sendXlsx(res, "sample_contact_group.xlsx", ["name", "phone", "email", "notes"], [{ name: "", phone: "", email: "", notes: "" }]);
});

router.get("/groups", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (_req, res) => {
    return res.status(200).json(await getAllWaContactGroups());
});

router.get("/groups/:id", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }
    return res.status(200).json(group);
});

router.post("/groups", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const requiredBodyFields = ["name"];
    const { isRequestBodyValid, missingRequestBodyFields, validatedRequestBody } = validateRequestBody(req.body, requiredBodyFields);
    if (!isRequestBodyValid) {
        return res.status(400).json({ error: `Missing ${missingRequestBodyFields?.join(",")}` });
    }
    try {
        const created_from = String(req.body.created_from || "manual");
        const audience = normalizeAudience({ created_from, audience: req.body.audience, audiences: req.body.audiences });
        let rows = [];
        if (req.body.preview_confirmed && Array.isArray(req.body.rows)) {
            rows = snapshotContacts(req.body.rows, { source: created_from === "excel" ? "excel" : "manual" }).valid;
        } else if (created_from === "excel") {
            const fetched = await recordsFromRequestBody(req.body);
            if (fetched.error) {
                return res.status(400).json({ error: fetched.error });
            }
            const normalized = normalizeContactImportRows(fetched.rows);
            rows = normalized.valid.map((row) => ({ ...row, source: "excel" }));
            if (!rows.length) {
                return res.status(400).json({
                    error: "No valid contacts after phone cleanup",
                    skipped_invalid: normalized.skipped_invalid,
                    skipped_duplicate: normalized.skipped_duplicate,
                });
            }
        } else {
            const resolved = await resolveGroupMembers({ ...req.body, created_from, audience });
            rows = resolved.valid;
        }
        if (!rows.length) {
            return res.status(400).json({ error: "No valid contacts to save" });
        }

        const id = await addWaContactGroup({
            name: String(validatedRequestBody.name).trim(),
            description: req.body.description || null,
            created_from,
            audience,
            created_by: req.user?.id || null,
        });
        const saved = await insertSnapshotContacts({ group_id: id, rows, created_by: req.user?.id || null });
        const group = await getWaContactGroupById({ id });
        await recordActivity({ user_id: req.user?.id, key: "CREATE_WA_GROUP", values: { group: group?.name } });
        return res.status(201).json({ ...group, inserted: saved.inserted, skipped_existing: saved.skipped_existing });
    } catch (error) {
        logger.error(`create group: ${error}`);
        return res.status(400).json({ error: "Failed to create group (name may already exist)" });
    }
});

router.patch("/groups/:id", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const existing = await getWaContactGroupById({ id: req.params.id });
    if (!existing) {
        return res.status(404).json({ error: "Group not found" });
    }
    const name = req.body.name != null ? String(req.body.name).trim() : existing.name;
    if (!name) {
        return res.status(400).json({ error: "name is required" });
    }
    try {
        await updateWaContactGroupById({
            id: req.params.id,
            name,
            description: req.body.description != null ? req.body.description : existing.description,
            active: req.body.active !== false && req.body.active !== 0,
            updated_by: req.user?.id || null,
        });
        return res.status(200).json(await getWaContactGroupById({ id: req.params.id }));
    } catch (error) {
        logger.error(`update group: ${error}`);
        return res.status(400).json({ error: "Failed to update group" });
    }
});

router.delete("/groups/:id", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const existing = await getWaContactGroupById({ id: req.params.id });
    if (!existing) {
        return res.status(404).json({ error: "Group not found" });
    }
    await softDeleteWaContactGroupById({ id: req.params.id, updated_by: req.user?.id || null });
    return res.sendStatus(204);
});

router.get("/groups/:id/contacts", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }
    const search = req.query.search || null;
    const limit = Number(req.query.limit) || 50;
    const offSet = Number(req.query.offSet) || 0;
    const [dataSet, recordsCount] = await Promise.all([
        getWaContactsByGroupId({ group_id: req.params.id, search, limit, offSet }),
        countWaContactsByGroupId({ group_id: req.params.id, search }),
    ]);
    return res.status(200).json({ recordsCount, dataSet });
});

router.post("/groups/:id/contacts", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }
    const { phone, reason: error } = cleanPhone(req.body.phone);
    if (error) {
        return res.status(400).json({ error });
    }
    try {
        const id = await addOrReactivateWaContact({
            group_id: req.params.id,
            user_id: req.body.user_id || null,
            name: req.body.name || null,
            email: req.body.email || null,
            phone,
            notes: req.body.notes || null,
            source: "manual",
            created_by: req.user?.id || null,
        });
        return res.status(201).json(await getWaContactById({ id }));
    } catch (err) {
        logger.error(`add contact: ${err}`);
        return res.status(400).json({ error: "Failed to add contact (duplicate phone in group?)" });
    }
});

router.patch("/groups/:id/contacts/:contactId", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const contact = await getWaContactById({ id: req.params.contactId });
    if (!contact || String(contact.group_id) !== String(req.params.id) || !contact.active) {
        return res.status(404).json({ error: "Contact not found" });
    }
    const { phone, reason: error } = cleanPhone(req.body.phone != null ? req.body.phone : contact.phone);
    if (error) {
        return res.status(400).json({ error });
    }
    const duplicate = await getWaContactByGroupAndPhone({ group_id: req.params.id, phone });
    if (duplicate && Number(duplicate.id) !== Number(contact.id) && Number(duplicate.active) === 1) {
        return res.status(400).json({ error: "Phone already exists in this group" });
    }
    await updateWaContactById({
        id: contact.id,
        user_id: req.body.user_id != null ? req.body.user_id : contact.user_id,
        name: req.body.name != null ? req.body.name : contact.name,
        email: req.body.email != null ? req.body.email : contact.email,
        phone,
        notes: req.body.notes != null ? req.body.notes : contact.notes,
        updated_by: req.user?.id || null,
    });
    return res.status(200).json(await getWaContactById({ id: contact.id }));
});

router.delete("/groups/:id/contacts/:contactId", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const contact = await getWaContactById({ id: req.params.contactId });
    if (!contact || String(contact.group_id) !== String(req.params.id)) {
        return res.status(404).json({ error: "Contact not found" });
    }
    await softDeleteWaContactById({ id: req.params.contactId });
    return res.sendStatus(204);
});

router.post("/groups/:id/contacts/import", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }

    const fetched = await recordsFromRequestBody(req.body);
    if (fetched.error) {
        return res.status(400).json({ error: fetched.error });
    }
    const records = fetched.rows;
    if (!records?.length) {
        return res.status(400).json({ error: "Provide csv_url, file_base64, or rows" });
    }

    const normalized = normalizeContactImportRows(records);
    const saved = await insertSnapshotContacts({
        group_id: req.params.id,
        rows: normalized.valid.map((row) => ({ ...row, source: "excel" })),
        created_by: req.user?.id || null,
    });

    return res.status(201).json({
        inserted: saved.inserted,
        skipped_duplicate: normalized.skipped_duplicate + saved.skipped_existing,
        skipped_invalid: normalized.skipped_invalid,
        invalid_samples: normalized.invalid_samples,
    });
});

router.post("/groups/:id/members", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }
    const created_from = String(req.body.created_from || "manual");
    let rows = [];
    if (req.body.preview_confirmed && Array.isArray(req.body.rows)) {
        rows = snapshotContacts(req.body.rows, { source: created_from === "excel" ? "excel" : "manual" }).valid;
    } else if (created_from === "excel") {
        const fetched = await recordsFromRequestBody(req.body);
        if (fetched.error) {
            return res.status(400).json({ error: fetched.error });
        }
        rows = normalizeContactImportRows(fetched.rows).valid.map((row) => ({ ...row, source: "excel" }));
    } else {
        const resolved = await resolveGroupMembers(req.body || {});
        rows = resolved.valid;
    }
    if (!rows.length) {
        return res.status(400).json({ error: "No valid contacts to add" });
    }
    const saved = await insertSnapshotContacts({
        group_id: req.params.id,
        rows,
        created_by: req.user?.id || null,
    });
    return res.status(201).json({
        inserted: saved.inserted,
        skipped_duplicate: saved.skipped_existing,
        group: await getWaContactGroupById({ id: req.params.id }),
    });
});

router.get("/groups/:id/export", requires_authority(AUTHORITIES.MANAGE_WA_CONTACT_GROUPS), async (req, res) => {
    const group = await getWaContactGroupById({ id: req.params.id });
    if (!group || !group.active) {
        return res.status(404).json({ error: "Group not found" });
    }
    const rows = await getAllActiveWaContactsByGroupId({ group_id: req.params.id });
    const safeName = String(group.name || "group").replace(/[^\w\-]+/g, "_");
    return sendXlsx(res, `${safeName}.xlsx`, ["name", "phone", "email", "notes", "source"], rows);
});

// -------------------- Send --------------------

router.post("/send", requires_authority(AUTHORITIES.SEND_WHATSAPP_PROMO), async (req, res) => {
    const template_name = String(req.body.template_name || "").trim();
    const language_code = String(req.body.language_code || req.body.language || "en").trim();
    if (!template_name) {
        return res.status(400).json({ error: "template_name is required" });
    }

    const listed = await getWhatsAppTemplates({
        template_name,
        template_language: language_code,
        pagination: false,
    });
    if (!listed.ok) {
        return res.status(listed.status || 500).json({ error: "Failed to verify template", msg91: listed.body });
    }

    const template =
        (listed.templates || []).find((t) => t.name === template_name && String(t.language) === language_code && t.status === "approved") ||
        (listed.templates || []).find((t) => t.name === template_name && t.status === "approved");

    if (!template) {
        return res.status(400).json({ error: "Template not found or not Approved — cannot send" });
    }

    const kindTypes = (template.components || []).map((c) => String(c?.type || "").toUpperCase());
    const kindButtons = ((template.components || []).find((c) => String(c?.type || "").toUpperCase() === "BUTTONS") || {}).buttons || [];
    const isOffer = kindTypes.includes("LIMITED_TIME_OFFER");
    const offerLinkIsDynamic = kindButtons.some(
        (b) => String(b?.type || "").toUpperCase() === "URL" && /\{\{\s*\d+\s*\}\}/.test(String(b?.url || "")),
    );
    if (kindTypes.includes("CAROUSEL") || kindButtons.some((b) => ["CATALOG", "MPM"].includes(String(b?.type || "").toUpperCase()))) {
        return res.status(400).json({
            error: "Sending Carousel and Product messages is not available yet. Use a Custom message.",
        });
    }
    if (isOffer && offerLinkIsDynamic) {
        return res.status(400).json({
            error: "This offer was created with a short website link, which MSG91 cannot send. Create the offer again in Sahas and use the new one.",
        });
    }
    let offerExpiresMs = null;
    if (isOffer) {
        const hours = Number(req.body.offer_expires_in_hours);
        if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
            return res.status(400).json({ error: "Choose when the offer ends (between 1 hour and 7 days)" });
        }
        offerExpiresMs = Date.now() + Math.round(hours * 3600 * 1000);
    }

    const varCount = template.body_variable_count || getBodyVariableCount(template.components);
    const headerFormat = template.header_format || getHeaderFormat(template.components);
    const requireMedia = ["IMAGE", "VIDEO", "DOCUMENT"].includes(String(headerFormat).toUpperCase());
    const needsCoupon = templateHasCopyCode(template.components);
    const couponCode = String(req.body.coupon_code || "").trim();
    if (needsCoupon && !couponCode) {
        return res.status(400).json({ error: "coupon_code is required for this template" });
    }
    const sharedMediaUrl = req.body.media_url || null;
    const sharedVars = Array.isArray(req.body.shared_vars) ? req.body.shared_vars : null;
    const useContactNameAsVar1 = req.body.use_contact_name_as_var1 === true;
    // Per-variable source: "fixed" (same text for everyone) or a contact field (name/phone/email/notes).
    const CONTACT_FIELDS = ["name", "phone", "email", "notes"];
    const varSources = Array.isArray(req.body.var_sources)
        ? req.body.var_sources.map((v) => (CONTACT_FIELDS.includes(String(v)) ? String(v) : "fixed"))
        : null;
    let skipped_missing_value = 0;

    if (requireMedia && !sharedMediaUrl && !req.body.csv_url && !req.body.file_base64 && !req.body.rows) {
        // group path needs shared media; excel path can supply per-row media_url
        if (req.body.group_id) {
            return res.status(400).json({ error: "media_url is required for this template header type" });
        }
    }

    let recipients = [];
    let skipped_invalid = 0;
    let skipped_duplicate = 0;
    let invalid_samples = [];

    if (req.body.group_id) {
        const group = await getWaContactGroupById({ id: req.body.group_id });
        if (!group || !group.active) {
            return res.status(404).json({ error: "Group not found" });
        }
        if (requireMedia && !sharedMediaUrl) {
            return res.status(400).json({ error: "media_url is required for this template header type" });
        }
        if (varSources) {
            for (let i = 0; i < varCount; i++) {
                if ((varSources[i] || "fixed") === "fixed" && !String(sharedVars?.[i] ?? "").trim()) {
                    return res.status(400).json({ error: `Enter the text for blank {{${i + 1}}}` });
                }
            }
        } else if (varCount > 0 && !useContactNameAsVar1 && (!sharedVars || sharedVars.length < varCount)) {
            return res.status(400).json({
                error: `Provide shared_vars (${varCount} values) or enable use_contact_name_as_var1 for group send`,
            });
        }

        const contacts = await getActivePhonesByGroupId({ group_id: req.body.group_id });
        const seen = new Set();
        for (const contact of contacts) {
            const { phone, reason: error } = cleanPhone(contact.phone);
            if (error || !phone) {
                skipped_invalid += 1;
                continue;
            }
            if (seen.has(phone)) {
                skipped_duplicate += 1;
                continue;
            }
            seen.add(phone);
            const vars = [];
            for (let i = 0; i < varCount; i++) {
                const src = varSources ? varSources[i] || "fixed" : i === 0 && useContactNameAsVar1 ? "name" : "fixed";
                if (src === "fixed") {
                    vars.push(sharedVars?.[i] ?? "");
                } else {
                    // contact field; if empty, fall back to the typed text for that blank
                    const val = String(contact[src] ?? "").trim() || String(sharedVars?.[i] ?? "").trim();
                    vars.push(val);
                }
            }
            if (varCount > 0 && vars.some((v) => !String(v).trim())) {
                skipped_missing_value += 1;
                seen.delete(phone);
                continue;
            }
            recipients.push({ phone, vars, media_url: sharedMediaUrl });
        }
    } else if (req.body.csv_url || req.body.file_base64 || Array.isArray(req.body.rows)) {
        const fetched = await recordsFromRequestBody(req.body);
        if (fetched.error) {
            return res.status(400).json({ error: fetched.error });
        }
        const records = fetched.rows;
        const normalized = normalizeSendImportRows(records, {
            variableCount: varCount,
            requireMedia: requireMedia && !sharedMediaUrl,
        });
        skipped_invalid = normalized.skipped_invalid;
        skipped_duplicate = normalized.skipped_duplicate;
        invalid_samples = normalized.invalid_rows;
        recipients = normalized.valid.map((row) => ({
            phone: row.phone,
            vars: row.vars,
            media_url: row.media_url || sharedMediaUrl,
        }));
        if (requireMedia) {
            const missingMedia = recipients.filter((r) => !r.media_url);
            if (missingMedia.length) {
                return res.status(400).json({
                    error: "media_url missing for one or more rows (required for this template)",
                    count: missingMedia.length,
                });
            }
        }
    } else {
        return res.status(400).json({ error: "Provide group_id or csv_url/rows" });
    }

    if (!recipients.length) {
        return res.status(400).json({
            error: skipped_missing_value
                ? "No one could be messaged: the contacts have no value for a blank. Type a fallback text for it."
                : "No valid recipients after phone validation",
            skipped_missing_value,
            skipped_invalid,
            skipped_duplicate,
            invalid_samples,
        });
    }

    if (req.body.dry_run === true) {
        // Check only: nothing is sent. Lets the UI show "N people will get this" before the real send.
        return res.status(200).json({
            ok: true,
            dry_run: true,
            will_send: recipients.length,
            skipped_invalid,
            skipped_duplicate,
            skipped_missing_value,
            invalid_samples,
            sample: recipients.slice(0, 3).map((r) => ({ phone_last4: String(r.phone).slice(-4), vars: r.vars })),
        });
    }

    const to_and_components = recipients.map((r) => ({
        to: [toMsg91Mobile(r.phone)],
        components: buildComponentsForRecipient({
            vars: r.vars,
            media_url: r.media_url,
            headerFormat,
            sharedMediaUrl,
            coupon_code: needsCoupon ? couponCode : null,
            offer_expires_ms: offerExpiresMs,
        }),
    }));

    const chunkSize = WA_SEND_CHUNK_SIZE;
    const chunks = chunkArray(to_and_components, chunkSize);
    const requestIds = [];
    const failures = [];

    for (const chunk of chunks) {
        const mailerResult = await postWhatsAppMailer({
            startMessage: `WhatsApp promo send ${template_name} (${chunk.length})`,
            body: {
                template_name: template.name,
                language_code: template.language || language_code,
                namespace: template.namespace || req.body.namespace || undefined,
                to_and_components: chunk,
            },
        });
        if (mailerResult.code !== 201) {
            failures.push({ code: mailerResult.code, body: mailerResult.body });
        } else {
            const rid = mailerResult.body?.msg91?.request_id || mailerResult.body?.request_id || mailerResult.body?.msg91?.data?.request_id;
            if (rid) requestIds.push(rid);
        }
    }

    if (failures.length && !requestIds.length) {
        return res.status(500).json({
            error: "Failed to send WhatsApp promo",
            failures,
            submitted: 0,
            skipped_invalid,
            skipped_duplicate,
            invalid_samples,
        });
    }

    await recordActivity({
        user_id: req.user?.id,
        key: "SEND_WA_PROMO",
        values: { template: template.name, count: recipients.length },
    });
    return res.status(201).json({
        ok: true,
        template_name: template.name,
        language: template.language,
        submitted: recipients.length,
        skipped_invalid,
        skipped_duplicate,
        skipped_missing_value,
        invalid_samples,
        request_ids: requestIds,
        request_id: requestIds[0] || null,
        partial_failures: failures.length ? failures : undefined,
    });
});

// -------------------- History (MSG91) --------------------

router.get("/logs", requires_authority(AUTHORITIES.READ_WA_PROMO_HISTORY), async (req, res) => {
    const { startDate, endDate, requestId, fields, limit } = req.query || {};
    if (!startDate || !endDate) {
        return res.status(400).json({
            error: "startDate and endDate are required (YYYY-MM-DD). MSG91 logs support a max ~3 day window.",
        });
    }
    const result = await getWhatsAppLogs({ startDate, endDate, requestId, fields, limit });
    if (result.ok && result.body?.error) {
        return res.status(400).json({ error: String(result.body.error) });
    }
    if (!result.ok) {
        return res.status(result.status || 500).json({ error: "Failed to fetch WhatsApp logs", msg91: result.body });
    }
    return res.status(200).json(result.body);
});

router.get("/analytics", requires_authority(AUTHORITIES.READ_WA_PROMO_HISTORY), async (req, res) => {
    const { startDate, endDate } = req.query || {};
    if (!startDate || !endDate) {
        return res.status(400).json({
            error: "startDate and endDate are required (YYYY-MM-DD). MSG91 analytics support up to ~31 days.",
        });
    }
    const result = await getWhatsAppAnalytics({ startDate, endDate });
    if (result.ok && result.body?.error) {
        return res.status(400).json({ error: String(result.body.error) });
    }
    if (!result.ok) {
        return res.status(result.status || 500).json({
            error: "Failed to fetch WhatsApp analytics",
            msg91: result.body,
        });
    }
    return res.status(200).json(result.body);
});

module.exports = router;
