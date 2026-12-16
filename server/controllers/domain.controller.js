const domainService = require("../services/domain.service");
const { logAudit } = require("../services/audit.service");

exports.listDomains = async (req, res) => {
  const items = await domainService.listDomains(req.user);
  res.json({ items });
};

exports.addDomain = async (req, res) => {
  const domain = await domainService.addDomain(req.user, req.validated.body.domain);
  logAudit({
    user: req.user,
    action: "DOMAIN_ADDED",
    resourceType: "domain",
    resourceId: domain.id,
    details: { domain: domain.domain },
    req,
  });
  res.status(201).json(domain);
};

exports.verifyDomain = async (req, res) => {
  const domain = await domainService.verifyDomain(req.user, req.validated.params.id);
  logAudit({
    user: req.user,
    action: "DOMAIN_VERIFIED",
    resourceType: "domain",
    resourceId: domain.id,
    details: { domain: domain.domain, status: domain.status },
    req,
  });
  res.json(domain);
};

exports.deleteDomain = async (req, res) => {
  await domainService.deleteDomain(req.user, req.validated.params.id);
  logAudit({
    user: req.user,
    action: "DOMAIN_DELETED",
    resourceType: "domain",
    resourceId: req.validated.params.id,
    req,
  });
  res.status(204).end();
};
