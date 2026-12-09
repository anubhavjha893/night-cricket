import { Owner } from "../models/Owner.js";
import { fail } from "../utils/http-error.js";

export const OWNER_LIMIT = 8;
export const OWNER_FULL_MESSAGE =
  "Owner registration is closed because the total number of owners have been selected. Please contact the committee member at 8825170314.";
export const activeOwners = { status: { $in: ["pending", "approved"] } };

export async function ownerCapacity() {
  const submitted = await Owner.countDocuments(activeOwners);
  return {
    limit: OWNER_LIMIT,
    submitted,
    remaining: Math.max(0, OWNER_LIMIT - submitted),
    isFull: submitted >= OWNER_LIMIT,
  };
}

// Each active submission owns a unique database slot. The unique index also
// protects concurrent submissions across server instances without transactions.
export async function withOwnerSeat(write) {
  // Existing registrations without slots reserve the first N free positions. This
  // count can only decrease: every new or corrected submission receives a slot.
  const legacy = await Owner.countDocuments({
    ...activeOwners,
    registrationSeat: null,
  });
  const assigned = await Owner.find({
    ...activeOwners,
    registrationSeat: { $ne: null },
  })
    .select("registrationSeat")
    .lean();
  const occupied = new Set(assigned.map((owner) => owner.registrationSeat));
  const seats = Array.from({ length: OWNER_LIMIT }, (_, index) => index + 1)
    .filter((seat) => !occupied.has(seat))
    .slice(legacy);
  for (const seat of seats) {
    try {
      return await write(seat);
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.registrationSeat)
        throw error;
    }
  }
  throw fail(409, OWNER_FULL_MESSAGE);
}
