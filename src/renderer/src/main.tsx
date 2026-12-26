import ReactDOM from "react-dom/client"
import "allotment/dist/style.css"
import "@xterm/xterm/css/xterm.css"
import "@fontsource-variable/inter"
import "@fontsource-variable/geist-mono"
import "./styles.css"
import { App } from "./App"
import { ErrorBoundary } from "./components/ErrorBoundary"
import { installInputModality } from "./inputModality"

installInputModality()

// NOTE: intentionally no React.StrictMode - its dev-only double-invoke of
// effects would create/kill each pty twice and make terminals flaky.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <ErrorBoundary>
        <App />
    </ErrorBoundary>
)
