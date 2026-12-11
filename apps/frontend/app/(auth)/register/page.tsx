"use client"

import { Suspense, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation } from "@tanstack/react-query"
import { z } from "zod"
import { registerSchema } from "@campbridge/shared"
import { FirstAid, ArrowRight } from "@phosphor-icons/react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { PasswordInput } from "@/components/ui/password-input"
import { ErrorSummary } from "@/components/error-summary"
import { ApiError, authApi, oauthErrorKey, oauthStartUrl } from "@/lib/api"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const baseRegisterFormSchema = registerSchema.extend({ confirmPassword: z.string() })
type RegisterValues = z.infer<typeof baseRegisterFormSchema>

function OAuthErrorAlert() {
  const searchParams = useSearchParams()
  const { t } = useI18n()
  const oauthError = searchParams.get("error")
  const oauthErrorMessage = oauthError ? t(oauthErrorKey(oauthError)) : null
  if (!oauthErrorMessage) return null
  return (
    <Alert variant="destructive" className="mb-4">
      <AlertDescription>{oauthErrorMessage}</AlertDescription>
    </Alert>
  )
}

export default function RegisterPage() {
  const router = useRouter()
  const { t } = useI18n()
  const [errorFocusKey, setErrorFocusKey] = useState(0)

  const registerFormSchema = baseRegisterFormSchema.refine((values) => values.password === values.confirmPassword, {
    path: ["confirmPassword"],
    message: t("auth.passwords_mismatch"),
  })

  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerFormSchema),
    defaultValues: { name: "", email: "", password: "", confirmPassword: "" },
  })

  const register = useMutation({
    mutationFn: (values: RegisterValues) =>
      authApi.register({
        name: values.name,
        email: values.email,
        password: values.password,
        role: "volunteer",
      }),
    onSuccess: () => router.replace("/login"),
  })

  const errorMessage =
    register.error instanceof ApiError ? register.error.message : register.error ? t("auth.register_failed") : null

  const fieldErrors = [
    form.formState.errors.name?.message ? { id: "name", message: form.formState.errors.name.message } : null,
    form.formState.errors.email?.message ? { id: "email", message: form.formState.errors.email.message } : null,
    form.formState.errors.password?.message ? { id: "password", message: form.formState.errors.password.message } : null,
    form.formState.errors.confirmPassword?.message
      ? { id: "confirmPassword", message: form.formState.errors.confirmPassword.message }
      : null,
  ].filter((e): e is { id: string; message: string } => Boolean(e))

  return (
    <Card>
      <h1 className="sr-only">{t("auth.register_title")}</h1>
      <CardHeader>
        <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10">
          <FirstAid className="size-5 text-primary" aria-hidden />
        </div>
        <CardTitle as="span" className="text-xl">{t("auth.register_title")}</CardTitle>
        <CardDescription>{t("auth.register_desc")}</CardDescription>
      </CardHeader>
      <CardContent>
        {register.isSuccess ? (
          <Alert>
            <AlertDescription>{t("auth.account_created")}</AlertDescription>
          </Alert>
        ) : (
          <>
            <Suspense fallback={null}>
              <OAuthErrorAlert />
            </Suspense>

            <div className="space-y-2">
              <a
                className={cn(buttonVariants({ variant: "outline" }), "w-full")}
                href={oauthStartUrl("google", "/dashboard")}
              >
                {t("auth.continue_google")}
              </a>
              <a
                className={cn(buttonVariants({ variant: "outline" }), "w-full")}
                href={oauthStartUrl("facebook", "/dashboard")}
              >
                {t("auth.continue_facebook")}
              </a>
              <a
                className={cn(buttonVariants({ variant: "outline" }), "w-full")}
                href={oauthStartUrl("github", "/dashboard")}
              >
                {t("auth.continue_github")}
              </a>
            </div>

            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-border" aria-hidden="true" />
              <span className="text-xs text-muted-foreground">{t("auth.or")}</span>
              <div className="h-px flex-1 bg-border" aria-hidden="true" />
            </div>

            <ErrorSummary title={t("form.fix_following")} errors={fieldErrors} focusKey={errorFocusKey} className="mb-4" />

            <form
              className="space-y-4"
              onSubmit={form.handleSubmit(
                (values) => {
                  setErrorFocusKey((k) => k + 1)
                  register.mutate(values)
                },
                () => {
                  setErrorFocusKey((k) => k + 1)
                }
              )}
              noValidate
            >
            <div className="space-y-1.5">
              <Label htmlFor="name">
                {t("auth.full_name")} <span aria-hidden="true" className="text-destructive">*</span>
              </Label>
              <Input id="name" autoComplete="name" aria-required="true" aria-invalid={Boolean(form.formState.errors.name)} aria-describedby={form.formState.errors.name ? "name-error" : undefined} {...form.register("name")} />
              {form.formState.errors.name ? (
                <p id="name-error" className="text-xs text-destructive">{form.formState.errors.name.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="email">
                {t("auth.email")} <span aria-hidden="true" className="text-destructive">*</span>
              </Label>
              <Input id="email" type="email" autoComplete="email" aria-required="true" aria-invalid={Boolean(form.formState.errors.email)} aria-describedby={form.formState.errors.email ? "email-error" : undefined} {...form.register("email")} />
              {form.formState.errors.email ? (
                <p id="email-error" className="text-xs text-destructive">{form.formState.errors.email.message}</p>
              ) : null}
            </div>

            <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              {t("auth.join_as_volunteer")}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">
                {t("auth.password")} <span aria-hidden="true" className="text-destructive">*</span>
              </Label>
              <PasswordInput id="password" autoComplete="new-password" aria-required="true" aria-invalid={Boolean(form.formState.errors.password)} aria-describedby={form.formState.errors.password ? "password-error" : undefined} {...form.register("password")} />
              {form.formState.errors.password ? (
                <p id="password-error" className="text-xs text-destructive">{form.formState.errors.password.message}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">
                {t("auth.confirm_password")} <span aria-hidden="true" className="text-destructive">*</span>
              </Label>
              <PasswordInput id="confirmPassword" autoComplete="new-password" aria-required="true" aria-invalid={Boolean(form.formState.errors.confirmPassword)} aria-describedby={form.formState.errors.confirmPassword ? "confirmPassword-error" : undefined} {...form.register("confirmPassword")} />
              {form.formState.errors.confirmPassword ? (
                <p id="confirmPassword-error" className="text-xs text-destructive">{form.formState.errors.confirmPassword.message}</p>
              ) : null}
            </div>

            {errorMessage ? (
              <Alert variant="destructive">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}

            <Button type="submit" className="w-full" disabled={register.isPending}>
              {register.isPending ? t("action.creating_account") : t("action.create_account")}
              {!register.isPending ? <ArrowRight data-icon="inline-end" aria-hidden /> : null}
            </Button>
          </form>
          </>
        )}

        <p className="mt-6 text-center text-sm text-muted-foreground">
          {t("auth.have_account")}{" "}
          <Link href="/login" className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {t("action.sign_in")}
          </Link>
        </p>
      </CardContent>
    </Card>
  )
}
