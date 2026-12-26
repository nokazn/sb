{
  description = "nokazn/sb";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs?ref=nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      nixpkgs,
      flake-utils,
      ...
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
      in
      {
        devShells.default = pkgs.mkShellNoCC {
          packages = with pkgs; [
            nixfmt
            treefmt
            just
            lefthook
            nodejs
            corepack
          ];

          shellHook = ''
            pnpm i
            if [ -e .git ]; then
              lefthook install
            fi
          '';
        };
      }
    );
}
