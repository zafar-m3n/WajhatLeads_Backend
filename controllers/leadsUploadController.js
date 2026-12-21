const { Op, UniqueConstraintError } = require("sequelize");
const validator = require("validator");
const { Lead, LeadStatus, LeadSource, LeadNote } = require("../models");
const { resError } = require("../utils/responseUtil");
const { normalizeEmail, normalizePhone, assignLeads, syncSales } = require("../utils/leadUtil");

const BATCH_SIZE = 300;

const sanitizeStr = (v) =>
  v === undefined || v === null
    ? ""
    : String(v)
        .replace(/\u00A0/g, " ")
        .trim();

const toSnakeValue = (label) => {
  if (!label) return null;
  return String(label)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
};

const chunkArray = (arr, size) => {
  const chunks = [];

  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }

  return chunks;
};

const importLeads = async (req, res) => {
  try {
    const { leads, fallback_source, is_new_source } = req.body;

    if (!Array.isArray(leads) || leads.length === 0) {
      return res.status(400).json({ success: false, error: "No leads provided." });
    }

    const sequelizeInstance = Lead.sequelize;

    const setupTransaction = await sequelizeInstance.transaction();

    try {
      const incomingSourceLabels = new Set();

      for (const r of leads) {
        const src = sanitizeStr(r?.source);
        if (src) incomingSourceLabels.add(src);
      }

      if (fallback_source) {
        incomingSourceLabels.add(sanitizeStr(fallback_source));
      }

      if (incomingSourceLabels.size) {
        const candidateRows = Array.from(incomingSourceLabels)
          .map((label) => ({
            value: toSnakeValue(label),
            label: String(label).trim().slice(0, 80),
          }))
          .filter((r) => r.value && r.label);

        const seenVals = new Set();
        const uniqueRows = [];

        for (const r of candidateRows) {
          if (!seenVals.has(r.value)) {
            seenVals.add(r.value);
            uniqueRows.push(r);
          }
        }

        if (uniqueRows.length) {
          await LeadSource.bulkCreate(uniqueRows, {
            ignoreDuplicates: true,
            transaction: setupTransaction,
          });
        }
      }

      await setupTransaction.commit();
    } catch (err) {
      await setupTransaction.rollback();
      throw err;
    }

    const [statuses, sources] = await Promise.all([LeadStatus.findAll(), LeadSource.findAll()]);

    const statusMap = new Map();

    for (const s of statuses) {
      if (s.label) statusMap.set(sanitizeStr(s.label).toLowerCase(), s);
      if (s.value) statusMap.set(sanitizeStr(s.value).toLowerCase(), s);
    }

    const defaultStatus = statusMap.get("new") || null;

    const sourceMap = new Map();

    for (const s of sources) {
      if (s.label) sourceMap.set(sanitizeStr(s.label).toLowerCase(), s);
      if (s.value) sourceMap.set(sanitizeStr(s.value).toLowerCase(), s);
    }

    let defaultSource = null;

    if (fallback_source) {
      const key = sanitizeStr(fallback_source).toLowerCase();
      defaultSource = sourceMap.get(key) || null;
    }

    const prepared = [];
    const notes = [];
    const seenEmails = new Set();
    const seenPhones = new Set();

    leads.forEach((row, idx) => {
      const r = row || {};

      const firstName = sanitizeStr(r.first_name);
      const lastName = sanitizeStr(r.last_name);
      const company = sanitizeStr(r.company);
      const country = sanitizeStr(r.country);
      const status = sanitizeStr(r.status);
      const source = sanitizeStr(r.source);
      const noteBody = sanitizeStr(r.notes);

      const email = normalizeEmail(sanitizeStr(r.email));
      const phoneRaw = sanitizeStr(r.phone) || null;
      const phone = normalizePhone(phoneRaw);

      const isEmptyRow =
        !firstName && !lastName && !company && !email && !phoneRaw && !country && !status && !source && !noteBody;

      const hasName = !!firstName || !!lastName;
      const hasContactMethod = !!email || !!phone;

      if (isEmptyRow) {
        notes.push({ index: idx, note: "empty_row" });
        return;
      }

      if (!hasContactMethod) {
        notes.push({ index: idx, note: "missing_contact_method" });
        return;
      }

      if (!hasName) {
        notes.push({ index: idx, email, phone: phoneRaw, note: "missing_name" });
        return;
      }

      if (email && !validator.isEmail(email)) {
        notes.push({ index: idx, email, note: "invalid_email_format" });
        return;
      }

      if (email && seenEmails.has(email)) {
        notes.push({ index: idx, email, note: "duplicate_email_in_file" });
        return;
      }

      if (email) seenEmails.add(email);

      if (phone && seenPhones.has(phone)) {
        notes.push({ index: idx, phone: phoneRaw, note: "duplicate_phone_in_file" });
        return;
      }

      if (phone) seenPhones.add(phone);

      let st = null;
      const rStatus = status.toLowerCase();

      if (rStatus) st = statusMap.get(rStatus);
      if (!st) st = defaultStatus;

      let src = null;
      const rSource = source.toLowerCase();

      if (rSource) {
        src = sourceMap.get(rSource);
      }

      if (!src && defaultSource) {
        src = defaultSource;
      }

      prepared.push({
        _rowIndex: idx,
        first_name: firstName || null,
        last_name: lastName || null,
        company: company || null,
        email,
        phone,
        country: country || null,
        status_id: st ? st.id : null,
        source_id: src ? src.id : null,
        _noteBody: noteBody,
        created_by: req.user?.id || null,
        updated_by: req.user?.id || null,
      });
    });

    if (prepared.length === 0) {
      return res.status(400).json({
        success: false,
        error: "No valid rows to import.",
        details: { notes },
      });
    }

    const batches = chunkArray(prepared, BATCH_SIZE);
    const createdLeads = [];

    for (const batch of batches) {
      const batchTransaction = await sequelizeInstance.transaction();

      try {
        const emails = batch.map((p) => p.email).filter(Boolean);
        const phones = batch.map((p) => p.phone).filter(Boolean);

        const whereClauses = [];

        if (emails.length) {
          whereClauses.push({ email: { [Op.in]: emails } });
        }

        if (phones.length) {
          whereClauses.push({ phone: { [Op.in]: phones } });
        }

        const existing = whereClauses.length
          ? await Lead.findAll({
              where: { [Op.or]: whereClauses },
              attributes: ["email", "phone"],
              transaction: batchTransaction,
            })
          : [];

        const existingEmails = new Set(existing.map((e) => e.email).filter(Boolean));
        const existingPhones = new Set(existing.map((e) => e.phone).filter(Boolean));

        const toInsert = [];

        for (const p of batch) {
          if (p.email && existingEmails.has(p.email)) {
            notes.push({ index: p._rowIndex, email: p.email, note: "duplicate_email_in_db" });
            continue;
          }

          if (p.phone && existingPhones.has(p.phone)) {
            notes.push({ index: p._rowIndex, phone: p.phone, note: "duplicate_phone_in_db" });
            continue;
          }

          toInsert.push(p);
        }

        if (toInsert.length === 0) {
          await batchTransaction.commit();
          continue;
        }

        const batchCreatedLeads = await Lead.bulkCreate(
          toInsert.map(({ _rowIndex, _noteBody, ...rest }) => rest),
          { validate: true, returning: true, transaction: batchTransaction },
        );

        if (req.user?.id && batchCreatedLeads.length) {
          const leadIds = batchCreatedLeads.map((l) => l.id);
          await assignLeads({
            leadIds,
            assigneeId: req.user.id,
            assignedBy: req.user.id,
            transaction: batchTransaction,
          });
          await syncSales({ leadIds, transaction: batchTransaction });
        }

        const notesPayload = [];

        for (let i = 0; i < batchCreatedLeads.length; i++) {
          const noteBody = toInsert[i]._noteBody;

          if (typeof noteBody === "string" && noteBody.trim().length > 0) {
            notesPayload.push({
              lead_id: batchCreatedLeads[i].id,
              author_id: req.user?.id || null,
              body: noteBody.trim(),
            });
          }
        }

        if (notesPayload.length) {
          await LeadNote.bulkCreate(notesPayload, { transaction: batchTransaction });
        }

        await batchTransaction.commit();

        createdLeads.push(...batchCreatedLeads);
      } catch (err) {
        // The database has already cancelled it when two imports block each other.
        if (!batchTransaction.finished) await batchTransaction.rollback();
        throw err;
      }
    }

    if (createdLeads.length === 0) {
      return res.status(409).json({
        success: false,
        error: "All rows are duplicates or invalid.",
        details: { notes },
      });
    }

    return res.status(201).json({
      success: true,
      message: `${createdLeads.length} leads imported successfully.`,
      summary: {
        attempted: leads.length,
        inserted: createdLeads.length,
        duplicates_or_skipped: notes.length,
      },
      notes,
      data: createdLeads,
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError || err.original?.code === "ER_LOCK_DEADLOCK") {
      return resError(
        res,
        "Some of these leads were added by someone else during the import. Import the file again to add the rest.",
        409,
      );
    }
    console.error("Import Error:", err);
    return res.status(500).json({ success: false, error: "Error importing leads." });
  }
};

const getTemplateSchema = async (req, res) => {
  try {
    return res.json({
      fields: ["first_name", "last_name", "company", "email", "phone", "country", "status", "source", "notes"],
      defaults: {
        status: "New",
        source: "Choose Fallback Source",
      },
      duplicate_check: "email_or_phone (phone compared by digits-only)",
      required_rules: [
        "A valid lead must have a first name or last name.",
        "A valid lead must have at least one contact method: phone or email.",
        "Company, country, source, status, and notes do not count as lead identifiers.",
      ],
      notes: [
        "Completely empty rows are skipped.",
        "Rows without first_name and last_name are skipped.",
        "Rows without both phone and email are skipped.",
        "If status is missing or invalid, 'new' is used.",
        "If source is missing or invalid, fallback source is used when provided.",
        "Unknown sources are created automatically (value = lowercase_with_underscores, label = original).",
        "Duplicates are detected by email OR phone; phone is normalized to digits-only for comparison.",
        "Rows with invalid email format are skipped.",
        "If a row includes 'notes', it is saved as the first note on that lead.",
      ],
    });
  } catch (err) {
    console.error("Schema Error:", err);
    return res.status(500).json({ success: false, error: "Could not fetch template schema." });
  }
};

module.exports = { importLeads, getTemplateSchema };
