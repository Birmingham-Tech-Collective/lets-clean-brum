import { render } from 'preact'
import { createEventsApi } from './api'
import { App } from './app'
// Fonts are bundled (latin subset only), so no request goes to a third-party font host.
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/space-grotesk/latin-700.css'
import './styles.css'

createEventsApi().then((api) => render(<App api={api} />, document.getElementById('app')!))
