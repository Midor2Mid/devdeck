/**
 * Install a hand-written `window.api` that is checked against the preload's api
 * type. The older stubs cast the whole object through `unknown`, so renaming an
 * IPC channel in preload left every suite green. Here an unknown namespace or
 * method is an excess-property error at typecheck, and a stub function's
 * parameters must fit the real ones.
 *
 * What it does not check: return shapes. A stub returns whatever the test needs
 * (often a trimmed object), so leaf functions are typed `(...real params) => unknown`.
 */
type Stub<T> = {
    [K in keyof T]?: T[K] extends (...a: infer A) => unknown
        ? (...a: A) => unknown
        : T[K] extends object
          ? Stub<T[K]>
          : T[K]
}

export type ApiStub = Stub<Window["api"]>

export function stubApi(api: ApiStub): void {
    ;(globalThis as unknown as { window: unknown }).window = { api }
}

export function clearApi(): void {
    delete (globalThis as unknown as { window?: unknown }).window
}
