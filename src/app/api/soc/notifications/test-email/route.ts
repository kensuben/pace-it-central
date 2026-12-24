import { requireRole } from "@/server/auth";
import { AppError } from "@/server/errors";
import { apiSuccess } from "@/server/http/apiResponse";
import { buildAlertEmail, getSmtpSettings, sendEmail } from "@/server/soc/emailService";

import { audit, handle } from "../../system/_shared";

export function POST(request: Request) {
  return handle(async () => {
    const user = await requireRole(["ADMIN"], request);
    const smtp = await getSmtpSettings();
    if (!smtp) throw new AppError("SMTP_NOT_CONFIGURED", "SMTP is not configured.", 409);
    try {
      await sendEmail(
        smtp,
        buildAlertEmail({ ruleId: "test", level: 0, ruleDescription: "Test email from PACE IT Central" }),
      );
    } catch (error) {
      const code = (error as { code?: string }).code ?? "UNKNOWN";
      throw new AppError("SMTP_FAILED", `The test email could not be sent (${code}).`, 502);
    }
    await audit(user, "soc.notification.test_email", "IntegrationConfig", "smtp");
    return apiSuccess({ sent: true });
  });
}
