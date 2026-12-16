import http from "./http";

export const listWorkspaces = async () => (await http.get("/workspaces")).data.items;

export const createWorkspace = async (payload) => (await http.post("/workspaces", payload)).data;

export const updateWorkspace = async (id, payload) => (await http.patch(`/workspaces/${id}`, payload)).data;

export const deleteWorkspace = async (id) => {
  await http.delete(`/workspaces/${id}`);
};

export const addWorkspaceMember = async (workspaceId, payload) =>
  (await http.post(`/workspaces/${workspaceId}/members`, payload)).data;

export const updateWorkspaceMemberRole = async (workspaceId, userId, role) =>
  (await http.patch(`/workspaces/${workspaceId}/members/${userId}`, { role })).data;

export const removeWorkspaceMember = async (workspaceId, userId) =>
  (await http.delete(`/workspaces/${workspaceId}/members/${userId}`)).data;
