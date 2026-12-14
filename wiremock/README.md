# WireMock stubs for Google Places

`aspire run` (Docker mode) starts a WireMock container with these stubs and points the backend at it,
so the meeting point box suggests places locally with no Google account, key or cost.

They imitate Google's [Places API (New)](https://developers.google.com/maps/documentation/places/web-service/place-autocomplete)
`POST /v1/places:autocomplete`: the answer depends on the text sent (`cannon`, `digbeth`, `typhoo`,
`selly`, `sutton`, `park`), and anything else gets a few general suggestions. The place ids start with
`mock-place-`, and the "Open in Google Maps" link still works with them (it falls back to a search for the text).

Mock mode (`LCB_USE_MOCKS=true`) needs no Docker and uses the backend's own fixed list instead
(`PLACE_SEARCH=mock`).
