.PHONY: up down seed seed-demo eval test test-backend test-web e2e lint

up:            ## Build and start the full stack (web :3500, api :8500)
	docker compose up -d --build

down:          ## Stop the stack
	docker compose down

seed:          ## Seed the demo workspace (users, collections, corpus)
	docker compose exec api python -m seed.seed

seed-demo:     ## Seed plus a few sample conversations
	docker compose exec api python -m seed.seed --conversations

eval:          ## Run the evaluation harness locally (needs Postgres on :5437)
	cd backend && uv run python -m eval.run_eval

test: test-backend test-web

test-backend:
	cd backend && uv run pytest -q

test-web:
	cd web && npm test

e2e:
	cd web && npx playwright test

lint:
	cd backend && uv run ruff check . && uv run mypy app tests eval seed
	cd web && npm run lint && npm run typecheck
