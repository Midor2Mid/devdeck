/// <reference types="vite/client" />

// Monaco's basic-language grammars ship as .js without declarations.
declare module "monaco-editor/esm/vs/basic-languages/typescript/typescript.js" {
    export const conf: unknown
    export const language: unknown
}
declare module "monaco-editor/esm/vs/basic-languages/javascript/javascript.js" {
    export const conf: unknown
    export const language: unknown
}
declare module "monaco-editor/esm/vs/basic-languages/css/css.js" {
    export const conf: unknown
    export const language: unknown
}
declare module "monaco-editor/esm/vs/basic-languages/scss/scss.js" {
    export const conf: unknown
    export const language: unknown
}
declare module "monaco-editor/esm/vs/basic-languages/less/less.js" {
    export const conf: unknown
    export const language: unknown
}
