import { Hono } from "hono";
import { supabaseCookieMiddleware } from "@/infrastructure/http/request-context";
import { adaptRoute } from "@/infrastructure/http/route-adapter";

import * as adminAiBudget from "@/modules/administration/routes/ai-budget";
import * as adminAuditLogs from "@/modules/administration/routes/audit-logs";
import * as adminTemplates from "@/modules/administration/routes/templates";
import * as adminUsers from "@/modules/administration/routes/users";
import * as adminUsersInvite from "@/modules/administration/routes/users-invite";
import * as adminUserById from "@/modules/administration/routes/user-by-id";
import * as adminUserQaRole from "@/modules/administration/routes/user-qa-role";
import * as adminUserResendInvite from "@/modules/administration/routes/user-resend-invite";

import * as automationRoot from "@/modules/automation/routes/automation";
import * as automationInteraction from "@/modules/automation/routes/interaction";
import * as automationScreenshots from "@/modules/automation/routes/screenshots";
import * as automationWorkbook from "@/modules/automation/routes/workbook";
import * as qaRunById from "@/modules/automation/routes/qa-run-by-id";
import * as qaRunExport from "@/modules/automation/routes/qa-run-export";

import * as browserAccountSession from "@/modules/connections/routes/browser-account-session";
import * as emailConnection from "@/modules/connections/routes/email-connection";
import * as instagramSession from "@/modules/connections/routes/instagram-session";
import * as zendeskSession from "@/modules/connections/routes/zendesk-session";
import * as oauthZendeskStart from "@/modules/connections/routes/oauth-zendesk-start";
import * as oauthZendeskCallback from "@/modules/connections/routes/oauth-zendesk-callback";
import * as oauthZendeskStatus from "@/modules/connections/routes/oauth-zendesk-status";

import * as conversionsRoute from "@/modules/workbooks/routes/conversions";
import * as myTemplatesRoute from "@/modules/test-cases/routes/my-templates";
import * as templateActivityRoute from "@/modules/test-cases/routes/template-activity";

import * as notificationsRoute from "@/modules/notifications/routes/notifications";
import * as notificationByIdRoute from "@/modules/notifications/routes/notification-by-id";

import * as oauthLibraryRoute from "@/modules/oauth-library/routes/configs";
import * as oauthLibraryPeopleRoute from "@/modules/oauth-library/routes/people";
import * as oauthLibraryByIdRoute from "@/modules/oauth-library/routes/config-by-id";
import * as oauthLibraryMembersRoute from "@/modules/oauth-library/routes/config-members";

import * as projectsRoute from "@/modules/projects/routes/projects";
import * as projectsPeopleRoute from "@/modules/projects/routes/people";
import * as projectActivityRoute from "@/modules/projects/routes/activity";
import * as projectDuplicateRoute from "@/modules/projects/routes/duplicate";
import * as projectEnvironmentsRoute from "@/modules/projects/routes/environments";
import * as projectMembersRoute from "@/modules/projects/routes/members";
import * as projectPoliciesRoute from "@/modules/projects/routes/policies";
import * as projectQaRoute from "@/modules/test-cases/routes/project-qa";
import * as projectQaTemplatesRoute from "@/modules/test-cases/routes/project-qa-templates";
import * as projectThresholdsRoute from "@/modules/projects/routes/thresholds";

import * as reviewsRoute from "@/modules/reviews/routes/reviews";
import * as systemStatusRoute from "@/modules/system/routes/status";

const app = new Hono();

app.use("/api/*", supabaseCookieMiddleware);

app.get("/api/health", (c) =>
  c.json({ ok: true, service: "qa-backend", runtime: "hono" }),
);

// Administration module
app.get("/api/admin/ai-budget", adaptRoute(adminAiBudget.GET));
app.put("/api/admin/ai-budget", adaptRoute(adminAiBudget.PUT));
app.get("/api/admin/audit-logs", adaptRoute(adminAuditLogs.GET));
app.get("/api/admin/templates", adaptRoute(adminTemplates.GET));
app.post("/api/admin/templates", adaptRoute(adminTemplates.POST));
app.get("/api/admin/users", adaptRoute(adminUsers.GET));
app.post("/api/admin/users/invite", adaptRoute(adminUsersInvite.POST));
app.get("/api/admin/users/:userId", adaptRoute(adminUserById.GET));
app.patch("/api/admin/users/:userId", adaptRoute(adminUserById.PATCH));
app.post("/api/admin/users/:userId/qa-role", adaptRoute(adminUserQaRole.POST));
app.post("/api/admin/users/:userId/resend-invite", adaptRoute(adminUserResendInvite.POST));

// Automation module
app.post("/api/automation", adaptRoute(automationRoot.POST));
app.get("/api/automation/interaction/:interactionId", adaptRoute(automationInteraction.GET));
app.post("/api/automation/interaction/:interactionId", adaptRoute(automationInteraction.POST));
app.get("/api/automation/:runId/screenshots/:filename", adaptRoute(automationScreenshots.GET));
app.get("/api/automation/:runId/workbook", adaptRoute(automationWorkbook.GET));
app.get("/api/qa/runs/:runId", adaptRoute(qaRunById.GET));
app.post("/api/qa/runs/:runId", adaptRoute(qaRunById.POST));
app.get("/api/qa/runs/:runId/export", adaptRoute(qaRunExport.GET));

// Connections module
app.get("/api/browser-account-session/:provider", adaptRoute(browserAccountSession.GET));
app.post("/api/browser-account-session/:provider", adaptRoute(browserAccountSession.POST));
app.delete("/api/browser-account-session/:provider", adaptRoute(browserAccountSession.DELETE));
app.get("/api/email-connection", adaptRoute(emailConnection.GET));
app.post("/api/email-connection", adaptRoute(emailConnection.POST));
app.delete("/api/email-connection", adaptRoute(emailConnection.DELETE));
app.get("/api/instagram-session", adaptRoute(instagramSession.GET));
app.post("/api/instagram-session", adaptRoute(instagramSession.POST));
app.delete("/api/instagram-session", adaptRoute(instagramSession.DELETE));
app.get("/api/zendesk-session", adaptRoute(zendeskSession.GET));
app.post("/api/zendesk-session", adaptRoute(zendeskSession.POST));
app.delete("/api/zendesk-session", adaptRoute(zendeskSession.DELETE));
app.get("/api/oauth/zendesk/start", adaptRoute(oauthZendeskStart.GET));
app.post("/api/oauth/zendesk/start", adaptRoute(oauthZendeskStart.POST));
app.get("/api/oauth/zendesk/callback", adaptRoute(oauthZendeskCallback.GET));
app.get("/api/oauth/zendesk/status", adaptRoute(oauthZendeskStatus.GET));
app.delete("/api/oauth/zendesk/status", adaptRoute(oauthZendeskStatus.DELETE));

// Workbooks & test-cases modules
app.post("/api/conversions", adaptRoute(conversionsRoute.POST));
app.get("/api/my-templates", adaptRoute(myTemplatesRoute.GET));
app.post("/api/my-templates", adaptRoute(myTemplatesRoute.POST));
app.get("/api/qa/template-activity", adaptRoute(templateActivityRoute.GET));

// Notifications module
app.get("/api/notifications", adaptRoute(notificationsRoute.GET));
app.patch("/api/notifications", adaptRoute(notificationsRoute.PATCH));
app.patch("/api/notifications/:notificationId", adaptRoute(notificationByIdRoute.PATCH));

// OAuth Library module
app.get("/api/oauth-library", adaptRoute(oauthLibraryRoute.GET));
app.post("/api/oauth-library", adaptRoute(oauthLibraryRoute.POST));
app.get("/api/oauth-library/people", adaptRoute(oauthLibraryPeopleRoute.GET));
app.get("/api/oauth-library/:configId", adaptRoute(oauthLibraryByIdRoute.GET));
app.patch("/api/oauth-library/:configId", adaptRoute(oauthLibraryByIdRoute.PATCH));
app.delete("/api/oauth-library/:configId", adaptRoute(oauthLibraryByIdRoute.DELETE));
app.put("/api/oauth-library/:configId/members", adaptRoute(oauthLibraryMembersRoute.PUT));

// Projects module
app.post("/api/projects", adaptRoute(projectsRoute.POST));
app.get("/api/projects/people", adaptRoute(projectsPeopleRoute.GET));
app.get("/api/projects/:projectId/activity/:activityId", adaptRoute(projectActivityRoute.GET));
app.post("/api/projects/:projectId/duplicate", adaptRoute(projectDuplicateRoute.POST));
app.post("/api/projects/:projectId/environments", adaptRoute(projectEnvironmentsRoute.POST));
app.put("/api/projects/:projectId/members", adaptRoute(projectMembersRoute.PUT));
app.get("/api/projects/:projectId/policies", adaptRoute(projectPoliciesRoute.GET));
app.put("/api/projects/:projectId/policies", adaptRoute(projectPoliciesRoute.PUT));
app.delete("/api/projects/:projectId/policies", adaptRoute(projectPoliciesRoute.DELETE));
app.post("/api/projects/:projectId/qa", adaptRoute(projectQaRoute.POST));
app.get("/api/projects/:projectId/qa/templates", adaptRoute(projectQaTemplatesRoute.GET));
app.post("/api/projects/:projectId/qa/templates", adaptRoute(projectQaTemplatesRoute.POST));
app.get("/api/projects/:projectId/thresholds", adaptRoute(projectThresholdsRoute.GET));
app.post("/api/projects/:projectId/thresholds", adaptRoute(projectThresholdsRoute.POST));

// Reviews & System modules
app.post("/api/qa/reviews", adaptRoute(reviewsRoute.POST));
app.get("/api/system/status", adaptRoute(systemStatusRoute.GET));

export default app;
