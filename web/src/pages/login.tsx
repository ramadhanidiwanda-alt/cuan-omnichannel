import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"

export function LoginPage() {
  const client = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password")
    setPending(true)
    setError(null)
    try {
      await post("/api/login", { password })
      await client.invalidateQueries()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }
  return (
    <main className="flex min-h-svh items-center justify-center bg-sidebar p-6">
      <div className="w-full max-w-100 space-y-6 rounded-xl border bg-background p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Omnichannel</h1>
          <p className="mt-1 text-sm text-muted-foreground">Masuk dengan kata sandi yang diatur di server.</p>
        </div>
        <form onSubmit={submit}>
          <FieldGroup>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="password">Kata sandi</FieldLabel>
              <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus aria-invalid={error ? true : undefined} />
              {error ? <FieldError>{error}</FieldError> : null}
            </Field>
            <Button type="submit" size="lg" disabled={pending}>{pending ? <Spinner /> : null} Masuk</Button>
          </FieldGroup>
        </form>
      </div>
    </main>
  )
}
