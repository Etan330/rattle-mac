# Homebrew Formula template for RattleMac (macOS only).
# Update `url` and `sha256` after publishing a tagged GitHub Release tarball.
class RattleMac < Formula
  desc "macOS-only bridge and local MCP server for Anthropic Rattle + AnTT proofs"
  homepage "https://github.com/Etan330/rattle-mac"
  url "https://github.com/Etan330/rattle-mac/archive/refs/tags/v0.1.1.tar.gz"
  sha256 "99a898bb2de1e2b509dc24db1ea8f6b4b4097e68caad9d63833c5bafe6802470"
  license "Apache-2.0"

  depends_on :macos
  depends_on "node"

  def install
    system "npm", "ci"
    system "npm", "run", "build"
    rm_r "node_modules"
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/rattle-mac.js" => "rattle-mac"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/rattle-mac --version")
    output = shell_output("#{bin}/rattle-mac doctor --json")
    assert_match "\"platform\": \"darwin\"", output
  end
end
