import http from "./http";

export const listDomains = async () => (await http.get("/domains")).data.items;

export const addDomain = async (domain) => (await http.post("/domains", { domain })).data;

export const verifyDomain = async (id) => (await http.post(`/domains/${id}/verify`)).data;

export const deleteDomain = async (id) => {
  await http.delete(`/domains/${id}`);
};
