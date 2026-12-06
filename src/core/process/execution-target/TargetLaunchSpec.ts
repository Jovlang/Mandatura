import { inferWSLDistroFromWindowsPath } from '@/core/process/execution-target/ExecutionTargetResolver';
import type { ExecutionTarget, TargetLaunchSpec } from '@/core/process/execution-target/types';
import { forwardWSLEnvironment, type WSLForwardedVariable } from '@/core/process/execution-target/WSLEnvironment';
import { getWSLExecutable } from '@/core/process/execution-target/WSLExecutable';
import { createExecutionPathMapper } from '@/core/process/execution-target/WSLPathMapper';

export interface BuildTargetLaunchSpecOptions {
  target: ExecutionTarget;
  command: string;
  args: readonly string[];
  hostCwd: string;
  env: Record<string, string>;
  forwardEnvironment?: readonly WSLForwardedVariable[];
}

// Capture startup exports in a separate process so rc files cannot consume or
// write protocol streams. Only validated variable names enter eval; values stay data.
const WSL_OUTER_SCRIPT = `# The outer shell retains protocol stdio and positional arguments.
if [ "\${MANDATURA_WSL_HOME+x}" = x ]; then
  export HOME=$MANDATURA_WSL_HOME
  unset MANDATURA_WSL_HOME
fi
mandatura_cwd=$PWD
mandatura_count=0
mandatura_umask=$(umask)
mandatura_entries=\${WSLENV:-}
while [ -n "$mandatura_entries" ]; do
  mandatura_entry=\${mandatura_entries%%:*}
  case "$mandatura_entries" in *:*) mandatura_entries=\${mandatura_entries#*:};; *) mandatura_entries=;; esac
  case "$mandatura_entry" in */*w*) continue;; esac
  mandatura_key=\${mandatura_entry%%/*}
  case "$mandatura_key" in ''|[0-9]*|*[!a-zA-Z0-9_]*) continue;; esac
  eval 'mandatura_present=\${'"$mandatura_key"'+x}'
  [ "$mandatura_present" = x ] || continue
  eval 'mandatura_value_'"$mandatura_count"'=\${'"$mandatura_key"'}'
  eval 'mandatura_key_'"$mandatura_count"'=$mandatura_key'
  mandatura_count=$((mandatura_count + 1))
done
if [ -n "\${SHELL:-}" ]; then
  umask 077
  MANDATURA_WSL_ENV_FILE=$(/usr/bin/mktemp /tmp/mandatura-env-XXXXXX 2>/dev/null)
  export MANDATURA_WSL_ENV_FILE
  mandatura_capture_pid=
  mandatura_watchdog_pid=
  mandatura_setsid=$(command -v setsid)
  mandatura_start_capture() {
    if [ -n "$mandatura_setsid" ]; then exec "$mandatura_setsid" "$@"; fi
    exec "$@"
  }
  mandatura_stop_capture() {
    [ -n "$mandatura_capture_pid" ] || return 0
    if [ -n "$mandatura_setsid" ]; then
      kill -TERM "-$mandatura_capture_pid" 2>/dev/null
      if kill -0 "-$mandatura_capture_pid" 2>/dev/null; then
        /bin/sleep 0.1
        kill -KILL "-$mandatura_capture_pid" 2>/dev/null
      fi
    else
      # Interactive startup shells may ignore TERM.
      kill -KILL "$mandatura_capture_pid" 2>/dev/null
    fi
  }
  mandatura_stop_watchdog() {
    if [ -n "$mandatura_watchdog_pid" ]; then
      kill -TERM "$mandatura_watchdog_pid" 2>/dev/null
      wait "$mandatura_watchdog_pid" 2>/dev/null
      mandatura_watchdog_pid=
    fi
  }
  mandatura_cleanup() {
    mandatura_stop_watchdog
    mandatura_stop_capture
    if [ -n "$mandatura_capture_pid" ]; then
      wait "$mandatura_capture_pid" 2>/dev/null
      mandatura_capture_pid=
    fi
    /bin/rm -f "$MANDATURA_WSL_ENV_FILE"
  }
  trap mandatura_cleanup 0
  trap 'exit 129' 1
  trap 'exit 130' 2
  trap 'exit 143' 15
  trap mandatura_stop_capture USR1
  mandatura_capture="exec /bin/sh -c 'export -p > \\"\\$MANDATURA_WSL_ENV_FILE\\"'"
  mandatura_captured=
  if [ -n "$MANDATURA_WSL_ENV_FILE" ]; then
    case "\${SHELL##*/}" in
      csh|tcsh) mandatura_start_capture "$SHELL" -c "$mandatura_capture" </dev/null >/dev/null 2>&1 &;;
      *) mandatura_start_capture "$SHELL" -l -i -c "$mandatura_capture" </dev/null >/dev/null 2>&1 &;;
    esac
    mandatura_capture_pid=$!
    (
      mandatura_timer_pid=
      trap '[ -z "$mandatura_timer_pid" ] || { kill -KILL "$mandatura_timer_pid" 2>/dev/null; wait "$mandatura_timer_pid" 2>/dev/null; }' 0
      trap 'exit' 1 2 15
      /bin/sleep 10 &
      mandatura_timer_pid=$!
      wait "$mandatura_timer_pid"
      mandatura_timer_pid=
      # Interrupt the owner's wait so a deadline always takes the fallback.
      kill -USR1 "$$"
    ) </dev/null >/dev/null 2>&1 &
    mandatura_watchdog_pid=$!
    wait "$mandatura_capture_pid" 2>/dev/null && mandatura_captured=yes
    mandatura_stop_watchdog
    # Stop remaining group members even if the capture shell has already exited.
    if [ -n "$mandatura_setsid" ]; then mandatura_stop_capture; fi
    wait "$mandatura_capture_pid" 2>/dev/null
    mandatura_capture_pid=
  fi
  if [ "$mandatura_captured" = yes ] && [ -s "$MANDATURA_WSL_ENV_FILE" ] &&
      (. "$MANDATURA_WSL_ENV_FILE") >/dev/null 2>&1; then
    . "$MANDATURA_WSL_ENV_FILE"
  else
    printf '%s\\n' 'Unable to capture WSL shell environment; using the base environment.' >&2
  fi
  mandatura_cleanup
  trap - 0 1 2 15 USR1
  unset -f mandatura_cleanup mandatura_start_capture mandatura_stop_capture mandatura_stop_watchdog
fi
mandatura_i=0
while [ "$mandatura_i" -lt "$mandatura_count" ]; do
  eval 'mandatura_key=\${mandatura_key_'"$mandatura_i"'}'
  eval 'mandatura_value=\${mandatura_value_'"$mandatura_i"'}'
  export "$mandatura_key=$mandatura_value"
  unset "mandatura_key_$mandatura_i" "mandatura_value_$mandatura_i"
  mandatura_i=$((mandatura_i + 1))
done
cd "$mandatura_cwd" || exit 1
mandatura_command=$1
shift
case "$mandatura_command" in '~/'*) mandatura_command=$HOME/\${mandatura_command#??};; esac
umask "$mandatura_umask"
unset MANDATURA_WSL_ENV_FILE mandatura_setsid mandatura_capture_pid mandatura_watchdog_pid mandatura_cwd mandatura_count mandatura_entries mandatura_entry mandatura_key mandatura_present mandatura_umask mandatura_capture mandatura_captured mandatura_i mandatura_value
exec "$mandatura_command" "$@"
`;

function quoteWindowsArgument(value: string): string {
  if (value && !/[\s"]/u.test(value)) return value;
  return `"${value.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\+)$/u, '$1$1')}"`;
}

export function buildTargetLaunchSpec(options: BuildTargetLaunchSpecOptions): TargetLaunchSpec {
  const { target } = options;
  const pathMapper = createExecutionPathMapper(target);
  const spawnCwd = options.hostCwd;

  const workspaceDistro = inferWSLDistroFromWindowsPath(options.hostCwd);
  if (
    target.method === 'wsl'
    && target.distroName
    && workspaceDistro
    && target.distroName.toLowerCase() !== workspaceDistro.toLowerCase()
  ) {
    throw new Error(
      `WSL distro override "${target.distroName}" does not match workspace distro "${workspaceDistro}"`,
    );
  }

  if (target.method === 'wsl' && !target.distroName) {
    throw new Error(
      'Unable to determine the WSL distro. Set WSL distro override or configure a default WSL distro.',
    );
  }

  const targetCwd = pathMapper.toTargetPath(spawnCwd);

  if (!targetCwd) {
    throw new Error('WSL mode only supports Windows drive paths and \\\\wsl$ or \\\\wsl.localhost workspace paths');
  }

  return {
    target,
    command: target.method === 'wsl' ? getWSLExecutable() : options.command,
    // WSL --exec uses CommandLineToArgvW on the remaining command line.
    // Windows limits the entire command line to 32,767 characters; large prompts
    // must use a provider-owned file or stdin transport rather than argv.
    // A fixed argv[0] avoids its special executable-name parsing; all caller
    // command/argument values reach the constant POSIX script as positional data.
    args: target.method === 'wsl'
      ? ['--distribution', target.distroName!, '--cd', targetCwd, '--exec',
          '/bin/sh', '-c', WSL_OUTER_SCRIPT, 'mandatura', options.command, ...options.args].map(quoteWindowsArgument)
      : [...options.args],
    ...(target.method === 'wsl' ? { windowsVerbatimArguments: true } : {}),
    spawnCwd,
    targetCwd,
    env: target.method === 'wsl'
      ? forwardWSLEnvironment(options.env, options.forwardEnvironment ?? [])
      : options.env,
    pathMapper,
  };
}
