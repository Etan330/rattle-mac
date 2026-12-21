# Homebrew Formula template for RattleMac (macOS only).
# Update `url` and `sha256` after publishing a tagged GitHub Release tarball.
class RattleMac < Formula
  desc "macOS-only bridge and local MCP server for Anthropic Rattle + AnTT proofs"
  homepage "https://github.com/Etan330/rattle-mac"
  url "https://github.com/Etan330/rattle-mac/archive/refs/tags/v0.3.0.tar.gz"
  sha256 "7bcff7102257b56af870cedef77b317219e4dc4272cc4446dc16bfb39b60a6c9"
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
