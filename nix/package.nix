{
  lib,
  stdenv,
  nodejs_22,
  pnpm,
  fetchPnpmDeps,
  pnpmConfigHook,
  makeWrapper,
  imagemagick,
}:

stdenv.mkDerivation (finalAttrs: {
  pname = "docent";
  version = (lib.importJSON ../package.json).version;

  # Everything tracked except the Nix files, so editing them does not rebuild the package.
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.difference ../. (
      lib.fileset.unions [
        ../flake.nix
        ../flake.lock
        ../nix
      ]
    );
  };

  # Update this hash after pnpm-lock.yaml changes (build once with lib.fakeHash to get it).
  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src;
    fetcherVersion = 4;
    hash = "sha256-Phkgumm165yHw4+tfdMo360hC87D/A+L1eFwlPM1Mw0=";
  };

  nativeBuildInputs = [
    nodejs_22
    pnpm
    pnpmConfigHook
    makeWrapper
  ];

  # `pnpm build` writes the static viewer (build/) and the library and CLI (dist/).
  buildPhase = ''
    runHook preBuild
    pnpm build
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    # Reinstall with only the runtime dependencies (pruning in place leaves the dev ones on disk).
    rm -r node_modules
    CI=true pnpm install --offline --prod --frozen-lockfile --ignore-scripts

    mkdir -p $out/lib/docent $out/bin
    cp -r package.json dist build schema grammars node_modules $out/lib/docent/
    install -Dm644 docs/AUTHORING.md $out/lib/docent/docs/AUTHORING.md

    # ImageMagick is only used by --png; a `magick` already on PATH wins.
    makeWrapper ${lib.getExe nodejs_22} $out/bin/docent \
      --add-flags $out/lib/docent/dist/cli/main.js \
      --suffix PATH : ${lib.makeBinPath [ imagemagick ]}
    # Temporary compatibility alias for the previous name.
    ln -s docent $out/bin/c4ish

    runHook postInstall
  '';

  # Run the installed CLI from outside the source tree.
  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    model=$PWD/examples/paged-reads/model.docent.json
    (cd "$TMPDIR" && $out/bin/docent validate "$model" && $out/bin/docent render "$model" --out "$TMPDIR/check.svg")
    test -s "$TMPDIR/check.svg"
    (cd "$TMPDIR" && $out/bin/docent export "$model" --tour --out "$TMPDIR/check.html")
    grep -q 'id="docent-data"' "$TMPDIR/check.html"
    $out/bin/docent --version | grep -q "^docent ${finalAttrs.version} "
    $out/bin/c4ish --version | grep -q "^docent ${finalAttrs.version} "
    $out/bin/docent guide | grep -q '"schemaVersion"'
    $out/bin/docent schema profile | grep -q profileVersion
    # Named code references need the shipped grammars.
    root=$PWD
    (cd "$TMPDIR" && $out/bin/docent code "$model" --root "$root" | grep -q 'resolved .*schema.ts#tables.stockItems  L10')
    # A model equals itself, and a review model of the comparison still validates.
    (cd "$TMPDIR" && $out/bin/docent diff "$model" "$model" --out "$TMPDIR/review.json" | grep -q ': 0 difference(s)' && $out/bin/docent validate "$TMPDIR/review.json")
    runHook postInstallCheck
  '';

  meta = {
    description = "Rapidly understand and communicate software design, architecture, and changes";
    homepage = "https://github.com/smantzavinos/docent";
    license = lib.licenses.mit;
    mainProgram = "docent";
    platforms = lib.platforms.unix;
  };
})
