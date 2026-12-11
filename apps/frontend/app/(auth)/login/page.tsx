"use client"

import { Suspense, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { loginSchema } from "@campbridge/shared"
import type { z } from "zod"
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

type LoginValues = z.infer<typeof loginSchema>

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

export default function LoginPage() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { t } = useI18n()
  const [errorFocusKey, setErrorFocusKey] = useState(0)

  const DEMO = [
    { label: t("role.volunteer"), email: "volunteer@campbridge.local", password: "demo1234" },
    { label: t("role.team_lead"), email: "lead@campbridge.local", password: "lead1234" },
  ]

  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  })

  const login = useMutation({
    mutationFn: (values: LoginValues) => authApi.login(values.email, values.password),
    onSuccess: async (data) => {
      queryClient.setQueryData(["auth", "me"], data)
      await queryClient.invalidateQueries({ queryKey: ["auth", "me"] })
      router.replace("/dashboard")
    },
  })

  const errorMessage =
    login.error instanceof ApiError
      ? login.error.code === "INVALID_CREDENTIALS"
        ? t("auth.invalid_credentials")
        : login.error.message
      : login.error
        ? t("auth.login_failed")
        : null

  const fieldErrors = [
    form.formState.errors.email?.message ? { id: "email", message: form.formState.errors.email.message } : null,
    form.formState.errors.password?.message ? { id: "password", message: form.formState.errors.password.message } : null,
  ].filter((e): e is { id: string; message: string } => Boolean(e))

  return (
    <Card>
      <h1 className="sr-only">{t("auth.login_title")}</h1>
      <CardHeader>
        <div className="mb-2 flex size-10 items-center justify-center rounded-xl bg-primary/10">
          <FirstAid className="size-5 text-primary" aria-hidden />
        </div>
        <CardTitle as="span" className="text-xl">{t("auth.login_title")}</CardTitle>
        <CardDescription>{t("auth.login_desc")}</CardDescription>
      </CardHeader>
      <CardContent>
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
              login.mutate(values)
            },
            () => {
              setErrorFocusKey((k) => k + 1)
            }
          )}
          noValidate
        >
          <div className="space-y-1.5">
            <Label htmlFor="email">
              {t("auth.email")} <span aria-hidden="true" className="text-destructive">*</span>
            </Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@campbridge.local"
              aria-required="true"
              aria-invalid={Boolean(form.formState.errors.email)}
              aria-describedby={form.formState.errors.email ? "email-error" : undefined}
              {...form.register("email")}
            />
            {form.formState.errors.email ? (
              <p id="email-error" className="text-xs text-destructive">{form.formState.errors.email.message}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password">
              {t("auth.password")} <span aria-hidden="true" className="text-destructive">*</span>
            </Label>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              aria-required="true"
              aria-invalid={Boolean(form.formState.errors.password)}
              aria-describedby={form.formState.errors.password ? "password-error" : undefined}
              {...form.register("password")}
            />
            {form.formState.errors.password ? (
              <p id="password-error" className="text-xs text-destructive">{form.formState.errors.password.message}</p>
            ) : null}
          </div>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <Button type="submit" className="w-full" disabled={login.isPending}>
            {login.isPending ? t("action.signing_in") : t("action.sign_in")}
            {!login.isPending ? <ArrowRight data-icon="inline-end" aria-hidden /> : null}
          </Button>
        </form>

        {process.env.NEXT_PUBLIC_DEMO_LOGIN === "true" ? (
          <div className="mt-5 space-y-2">
            <p className="text-xs font-medium text-muted-foreground">{t("auth.demo_accounts")}</p>
            <div className="flex gap-2">
              {DEMO.map((demo) => (
                <Button
                  key={demo.email}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="flex-1"
                  onClick={() => {
                    form.setValue("email", demo.email)
                    form.setValue("password", demo.password)
                  }}
                >
                  {demo.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        <p className="mt-6 text-center text-sm text-muted-foreground">
          {t("auth.no_account")}{" "}
          <Link href="/register" className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {t("auth.create_one")}
          </Link>
        </p>
      </CardContent>
    </Card>
  )
}
