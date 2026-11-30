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
      isNoBlockForOthers: facility.noBlockForOthers,
      eligible: true,
      mayBlockForOthers: !facility.noBlockForOthers,
    };
  }
  const uname = user.username.trim().toLowerCase();
  const role = user.primaryRole;

  const isDeniedBooking =
    facility.blockedUsernames.some((u) => u.toLowerCase() === uname) ||
    (role !== null && facility.blockedRoles.includes(role));

  const isNoBlockForOthers =
    facility.noBlockForOthers ||
    facility.noBlockForOthersUsernames.some((u) => u.toLowerCase() === uname) ||
    (role !== null && facility.noBlockForOthersRoles.includes(role));

  const roleAllowed =
    facility.allowedRoles.length === 0 || (role !== null && facility.allowedRoles.includes(role));

  return {
    isDeniedBooking,
    isNoBlockForOthers,
    eligible: !isDeniedBooking && roleAllowed,
    mayBlockForOthers: !isDeniedBooking && !isNoBlockForOthers && user.baseMayBlockForOthers,
  };
}
