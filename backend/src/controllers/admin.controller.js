import { Owner, Player } from "../models/index.js";
import { fail } from "../utils/http-error.js";
import { idIsValid } from "../utils/object-id.js";
import { decisionSchema } from "../validators/admin.schema.js";
import { tournament } from "../config/tournament.js";

export async function getAdminSummary(req, res) {
  const [[result], [ownerResult]] = await Promise.all([
    Player.aggregate([
      {
        $set: {
          decisionHistory: {
            $reduce: {
              input: { $ifNull: ["$notifications", []] },
              initialValue: { seenRejection: false, reapproved: false },
              in: {
                seenRejection: {
                  $or: [
                    "$$value.seenRejection",
                    { $eq: ["$$this.kind", "rejected"] },
                  ],
                },
                reapproved: {
                  $or: [
                    "$$value.reapproved",
                    {
                      $and: [
                        "$$value.seenRejection",
                        { $eq: ["$$this.kind", "approved"] },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                pending: {
                  $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                },
                approved: {
                  $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
                },
                rejected: {
                  $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
                },
                reapprovedAfterRejection: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ["$status", "approved"] },
                          "$decisionHistory.reapproved",
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          reapprovedPlayers: [
            {
              $match: {
                status: "approved",
                "decisionHistory.reapproved": true,
              },
            },
            { $sort: { reviewedAt: -1, _id: 1 } },
            { $limit: 10 },
            {
              $project: {
                _id: 0,
                name: 1,
                registrationId: 1,
                reviewedAt: 1,
                submissionRevision: 1,
              },
            },
          ],
        },
      },
    ]).option({ maxTimeMS: 2000 }),
    Owner.aggregate([
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                pending: {
                  $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] },
                },
                approved: {
                  $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] },
                },
                rejected: {
                  $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] },
                },
                reapprovedAfterRejection: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ["$status", "approved"] },
                          { $gt: [{ $ifNull: ["$submissionRevision", 0] }, 0] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          reapprovedOwners: [
            { $match: { status: "approved", submissionRevision: { $gt: 0 } } },
            { $sort: { reviewedAt: -1, _id: 1 } },
            { $limit: 10 },
            {
              $project: {
                _id: 0,
                name: 1,
                registrationId: 1,
                reviewedAt: 1,
                submissionRevision: 1,
              },
            },
          ],
        },
      },
    ]).option({ maxTimeMS: 2000 }),
  ]);
  const totals = result?.totals[0] || {
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    reapprovedAfterRejection: 0,
  };
  const ownerTotals = ownerResult?.totals[0] || {
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    reapprovedAfterRejection: 0,
  };
  const players = {
    ...totals,
    approvedCollection: totals.approved * tournament.fee,
    reapprovedPlayers: result?.reapprovedPlayers || [],
  };
  const owners = {
    ...ownerTotals,
    approvedCollection: ownerTotals.approved * 1100,
    reapprovedOwners: ownerResult?.reapprovedOwners || [],
  };
  const all = Object.fromEntries(
    [
      "total",
      "pending",
      "approved",
      "rejected",
      "reapprovedAfterRejection",
      "approvedCollection",
    ].map((key) => [key, players[key] + owners[key]]),
  );
  res.json({ ...players, players, owners, all });
}

export async function listPlayers(req, res) {
  const status = ["pending", "approved", "rejected"].includes(req.query.status)
    ? req.query.status
    : null;
  const search = String(req.query.search || "")
    .trim()
    .slice(0, 100);
  const filter = status ? { status } : {};
  if (search)
    filter.$or = ["name", "phone", "registrationId"].map((key) => ({
      [key]: {
        $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        $options: "i",
      },
    }));
  const page = Number(req.query.page || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 500)
    throw fail(
      400,
      "Page must be an integer between 1 and 500. Refine your search for more results.",
    );
  const [players, total, groups] = await Promise.all([
    Player.find(filter)
      .select("name phone registrationId roles status createdAt playerPhotoId")
      .sort({ name: 1, _id: 1 })
      .skip((page - 1) * 20)
      .limit(20)
      .maxTimeMS(2000)
      .lean(),
    Player.countDocuments(filter).maxTimeMS(2000),
    Player.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).option({ maxTimeMS: 2000 }),
  ]);
  res.json({
    players,
    total,
    page,
    pages: Math.ceil(total / 20),
    counts: Object.fromEntries(groups.map((group) => [group._id, group.count])),
  });
}

export async function getPlayerDetails(req, res) {
  if (!idIsValid(req.params.id)) throw fail(404, "Player not found.");
  const projection = req.query.fields === "photo" ? "playerPhotoId" : undefined;
  const player = await Player.findById(req.params.id, projection).lean();
  if (!player) throw fail(404, "Player not found.");
  res.json(player);
}

export async function reviewPlayer(req, res) {
  if (!idIsValid(req.params.id)) throw fail(404, "Player not found.");
  const result = decisionSchema.safeParse(req.body);
  if (!result.success)
    throw fail(400, "Choose approve or reject and enter a valid reason.");
  const { status, reason, submissionRevision = 0 } = result.data;
  if (status === "rejected" && reason.length < 5)
    throw fail(400, "Give a clear rejection reason of at least 5 characters.");
  const existing = await Player.findById(req.params.id);
  if (!existing) throw fail(404, "Player not found.");
  if ((existing.submissionRevision || 0) !== submissionRevision)
    throw fail(
      409,
      "This player has submitted corrections. Refresh and review the latest details before deciding.",
    );
  const message =
    status === "approved"
      ? `Congratulations, ${existing.name}! Your details and payment have been verified for UGM Cricket Season 2. We will inform you soon about the auction dates.`
      : `Your UGM Cricket Season 2 registration was rejected. Reason: ${reason}`;
  const updated = await Player.findOneAndUpdate(
    {
      _id: req.params.id,
      status: "pending",
      $or: [
        { submissionRevision },
        ...(submissionRevision === 0
          ? [{ submissionRevision: { $exists: false } }]
          : []),
      ],
    },
    {
      $set: {
        status,
        rejectionReason: status === "rejected" ? reason : "",
        reviewedAt: new Date(),
        reviewedBy: req.user._id,
      },
      $push: {
        notifications: { kind: status, message, createdAt: new Date() },
      },
    },
    { returnDocument: "after" },
  );
  if (!updated)
    throw fail(
      409,
      "This application has already been reviewed. Refresh to see its current status.",
    );
  res.json({
    status: updated.status,
    message:
      "Decision saved. The player’s in-app notification has been created.",
  });
}
