PORT ?= 8085
FS_REF ?= https://github.com/erseco/facturascripts.git
FS_REF_BRANCH ?= feature/add-sqlite-support

.PHONY: help up deps build-version prepare bundle serve test coverage test-mutation test-e2e lint format clean reset sqlite-branch

help:
	@printf '%s\n' 'FacturaScripts Playground Make targets:' '' '  make deps      Install npm dependencies' '  make prepare   Sync browser deps and prepare runtime assets' '  make bundle    Build the readonly FacturaScripts bundle' '  make serve     Start the local dev server' '  make up        Run bundle + serve' '  make test      Run unit tests' '  make coverage  Run unit tests with lcov coverage' '  make test-mutation Run incremental StrykerJS mutation tests (slow)' '  make test-e2e  Run Playwright browser tests' '  make lint      Run Biome linter' '  make format    Auto-fix lint and formatting issues' '  make clean     Remove generated caches and bundle artifacts' '  make reset     Alias of clean plus cache reset' '' 'Common overrides:' '  PORT=9090 make serve' '  FS_REF=<repo> FS_REF_BRANCH=<branch> make bundle'

deps:
	npm install

# Build metadata (the deployment Build ID) is generated, never committed.
# CI exports BUILD_VERSION so every invocation in one pipeline run reuses it.
build-version:
	npm run build:version

prepare: deps build-version
	npm run sync-browser-deps
	npm run build-worker
	npm run prepare-runtime

bundle: prepare
	FS_REF=$(FS_REF) FS_REF_BRANCH=$(FS_REF_BRANCH) npm run bundle

sqlite-branch:
	FS_REF=$(FS_REF) FS_REF_BRANCH=$(FS_REF_BRANCH) sh scripts/build-sqlite-branch.sh

# src/generated/build-version.js is generated and git-ignored; several tests
# (and the modules they import) expect it to exist.
test: build-version
	node --test tests/*.test.mjs

coverage: build-version
	mkdir -p coverage
	npx c8 --all --src . --include='*.js' --include='src/**' --include='lib/**' --include='scripts/**' \
		--exclude='src/generated/**' --exclude='**/*.config.*' --exclude='sw.bundle.js' \
		--reporter=lcovonly --reporter=text-summary --report-dir=coverage \
		node --test tests/*.test.mjs

# Mutation testing (StrykerJS): incremental, scoped in stryker.config.json.
# The generated build-version module is required by the tests, so generate it
# before Stryker copies the project into its sandbox. Report in
# reports/mutation/index.html.
test-mutation: build-version
	npx stryker run

test-e2e:
	npm run test:e2e

lint:
	npx @biomejs/biome check

format:
	npx @biomejs/biome check --fix

serve:
	PORT=$(PORT) node ./scripts/dev-server.mjs

up: bundle serve

clean:
	rm -rf .cache
	rm -rf vendor
	rm -rf dist
	rm -rf assets/facturascripts/*
	rm -rf assets/manifests/*
	touch assets/facturascripts/.gitkeep assets/manifests/.gitkeep

reset: clean
	rm -rf .cache
