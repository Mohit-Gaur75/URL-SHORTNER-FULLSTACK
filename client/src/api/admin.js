import http from "./http";

export const getAdminOverview = async () => {
  const { data } = await http.get("/admin/overview");
  return data;
};

export const getAdminAuditLogs = async ({ page = 1, limit = 15 } = {}) => {
  const { data } = await http.get("/admin/audit", { params: { page, limit } });
  return data;
};
