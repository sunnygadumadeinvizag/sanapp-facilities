export type FacilityAccessOverrides = {
  allowedRoles: string[];
  blockedRoles: string[];
  blockedUsernames: string[];
  noBlockForOthers: boolean;
  noBlockForOthersRoles: string[];
  noBlockForOthersUsernames: string[];
};

export function evaluateFacilityBookingAccess(
  facility: FacilityAccessOverrides,
  user: {
    username: string;
    primaryRole: string | null;
    isAdmin: boolean;
    baseMayBlockForOthers: boolean;
  }
) {
  if (user.isAdmin) {
    return {
      isDeniedBooking: false,
      isNoBlockForOthers: false,
      eligible: true,
      mayBlockForOthers: true,
    };
  }
  const uname = user.username.trim().toLowerCase();
  const role = user.primaryRole;

  const isDeniedBooking =
    facility.blockedUsernames.some((u) => u.toLowerCase() === uname) ||
    (role !== null && facility.blockedRoles.includes(role));

  const hasScopedNoBlock =
    facility.noBlockForOthersRoles.length > 0 || facility.noBlockForOthersUsernames.length > 0;
  const isNoBlockForOthers =
    facility.noBlockForOthers &&
    (!hasScopedNoBlock ||
      facility.noBlockForOthersUsernames.some((u) => u.toLowerCase() === uname) ||
      (role !== null && facility.noBlockForOthersRoles.includes(role)));

  const roleAllowed =
    facility.allowedRoles.length === 0 || (role !== null && facility.allowedRoles.includes(role));

  return {
    isDeniedBooking,
    isNoBlockForOthers,
    eligible: !isDeniedBooking && roleAllowed,
    mayBlockForOthers: !isDeniedBooking && !isNoBlockForOthers && user.baseMayBlockForOthers,
  };
}
