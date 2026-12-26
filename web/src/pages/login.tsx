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
    <main className="flex min-h-svh bg-muted">
      <section className="hidden flex-1 flex-col justify-between bg-sidebar p-12 text-white lg:flex">
        <p className="font-semibold">Omnichannel</p>
        <p className="max-w-md text-3xl leading-tight font-medium tracking-tight">Pesanan, stok, dan pengiriman semua toko, dari satu meja kerja.</p>
        <p className="text-[13px] text-[#b9c2d4]">lewat Cuan Insight</p>
      </section>
      <section className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-85 space-y-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Masuk</h1>
            <p className="mt-1 text-sm text-muted-foreground">Pakai kata sandi yang diatur di server.</p>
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
      </section>
    </main>
  )
}
