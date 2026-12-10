import { render } from 'preact'
import { createEventsApi } from './api'
import { App } from './app'
import { createAuthClient } from './auth'
// Fonts are bundled (latin subset only), so no request goes to a third-party font host.
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/space-grotesk/latin-700.css'
import './styles.css'

const auth = createAuthClient()
createEventsApi(auth).then((api) => render(<App api={api} auth={auth} />, document.getElementById('app')!))
