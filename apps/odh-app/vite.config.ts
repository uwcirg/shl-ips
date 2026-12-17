import { sveltekit } from '@sveltejs/kit/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
	// .env, plus the container's environment (docker-compose.yaml)
	const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
	return {
		plugins: [sveltekit()],
		server: {
			// Listen on all interfaces, so the dev server can be reached in a container
			host: true,
			// The host name it's served at behind an ingress (see docker-compose.traefik-ingress.yaml)
			allowedHosts: [env.SERVER_NAME || 'localhost'],
			port: env.DEV_SERVER_PORT ? Number(env.DEV_SERVER_PORT) : 5190,
			strictPort: true
		},
		// Pre-bundle at startup; discovering it on first page load makes Vite re-optimize and reload
		// mid-render.
		optimizeDeps: {
			include: ['@sveltestrap/sveltestrap']
		},
		test: {
			include: ['src/**/*.{test,spec}.{js,ts}']
		}
	};
});
