import fs from 'node:fs';
import path from 'node:path';

export interface ScaffoldResult {
  kind: 'rattle' | 'antt';
  created: string[];
  skipped: string[];
}

function writeIfAbsent(
  rootDir: string,
  relPath: string,
  content: string,
  force: boolean,
  created: string[],
  skipped: string[],
): void {
  const fullPath = path.join(rootDir, relPath);
  if (fs.existsSync(fullPath) && !force) {
    skipped.push(relPath);
    return;
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  created.push(relPath);
}

/**
 * Generates minimal upstream-compatible starter files for Rattle (Bazel) or standalone AnTT.
 */
export function scaffoldProject(
  rootDir: string,
  kind: 'rattle' | 'antt',
  force = false,
): ScaffoldResult {
  const created: string[] = [];
  const skipped: string[] = [];

  if (kind === 'rattle') {
    writeIfAbsent(
      rootDir,
      'MODULE.bazel',
      `bazel_dep(name = "rattle")
local_path_override(
    module_name = "rattle",
    path = "/opt/rattle/rattle",
)
`,
      force,
      created,
      skipped,
    );

    writeIfAbsent(
      rootDir,
      'BUILD.bazel',
      `load("@rattle//bazel:rules.bzl", "rattle_binary")

rattle_binary(
    name = "main",
    deps = ["@rattle//library/std"],
)
`,
      force,
      created,
      skipped,
    );

    writeIfAbsent(
      rootDir,
      'src/main.rt',
      `#![targets("x86_64-linux")]

#[total]
pub fn add_bounded(a: u32, b: u32) -> u32
    requires { a + b < 4294967296 }
    ensures { result ≡ a + b }
{
    a + b
}

fn main() {}
`,
      force,
      created,
      skipped,
    );

    writeIfAbsent(
      rootDir,
      'specs/Lib.antt',
      `from Prim.Native.Nat use suc, zero
from RattleGenerated.Prelude use ℕ, ◌+◌, ◌<◌, ◌≡◌
`,
      force,
      created,
      skipped,
    );

    writeIfAbsent(
      rootDir,
      'proofs/Lib.antt',
      `pub from Rattle.core.specs.Lemmas.Auto use auto as default_tactic
`,
      force,
      created,
      skipped,
    );

    return { kind, created, skipped };
  }

  writeIfAbsent(
    rootDir,
    'antt-project.json',
    `${JSON.stringify(
      {
        name: 'demo',
        mounts: {
          std: '/opt/rattle/antt/lib',
          native: '/opt/rattle/antt/lib/native',
        },
        'native-extensions': ['nat'],
      },
      null,
      2,
    )}\n`,
    force,
    created,
    skipped,
  );

  writeIfAbsent(
    rootDir,
    'src/Lib.antt',
    `from Prim.Native.Nat use suc, zero, ℕ, ◌+◌
from native.Nat use zero-add
from std.Path use refl, ◌≡◌

double : ℕ → ℕ
double n = n + n

double-zero : double zero ≡ zero
unfolding double
double-zero = refl
`,
    force,
    created,
    skipped,
  );

  return { kind, created, skipped };
}
