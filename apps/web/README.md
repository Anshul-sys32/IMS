# IMS Web

Responsive React/TypeScript inventory dashboard for authenticated IMS users.

## Development

```sh
npm install
npm run dev
```

Set `VITE_API_BASE_URL` in a local `.env` file. A short-lived bearer token can be entered in the dashboard for inventory balance requests.

## Build

```sh
npm run build
npm run lint
```

The current UI is an MVP foundation. Operational mutation screens, role-specific navigation, and offline local storage remain pending confirmation and implementation.
