import { render } from 'preact'
import { createEventsApi } from './api'
import { App } from './app'
import './styles.css'

render(<App api={createEventsApi()} />, document.getElementById('app')!)
