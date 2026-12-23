import { getTranslations, setRequestLocale } from "next-intl/server";

import { AuthSplitLayout } from "@/components/auth/AuthSplitLayout";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { requireAppLocale } from "@/i18n/locale";

export const dynamic = "force-dynamic";

interface ResetPasswordPageProps {
  params: Promise<{
    locale: string;
  }>;
  searchParams: Promise<{
    token?: string;
    error?: string;
  }>;
}

export default async function ResetPasswordPage({
  params,
  searchParams,
}: ResetPasswordPageProps) {
  const { locale: requestedLocale } = await params;
  const locale = requireAppLocale(requestedLocale);
  const query = await searchParams;

  setRequestLocale(locale);

  const t = await getTranslations({
    locale,
    namespace: "Auth",
  });

  const token = query.token?.trim() || null;

  return (
    <AuthSplitLayout
      brand={t("brand")}
      photoTitle={t("photoTitle")}
      photoSubtitle={t("photoSubtitle")}
    >
      <ResetPasswordForm
        token={token}
        tokenError={query.error === "INVALID_TOKEN"}
      />
    </AuthSplitLayout>
  );
}
