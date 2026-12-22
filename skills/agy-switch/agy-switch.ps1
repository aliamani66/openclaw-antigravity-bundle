param(
  [Parameter(Position = 0)]
  [string]$Action = "list",

  [Parameter(Position = 1)]
  [string]$Target = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# Support shorthand: `agy-switch.ps1 2` -> Action="switch", Target="2"
if ($Action -match '^\d+$' -and -not $Target) {
  $Target = $Action
  $Action = "switch"
}

$cfgPath = Join-Path $env:USERPROFILE ".antigravity_tools\gui_config.json"
if (-not (Test-Path $cfgPath)) {
  Write-Output "ERROR: gui_config.json not found at $cfgPath"
  exit 1
}

$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$port = if ($cfg.proxy -and $cfg.proxy.port) { [int]$cfg.proxy.port } else { 8045 }
$token = if ($cfg.proxy -and $cfg.proxy.admin_password) {
  $cfg.proxy.admin_password
} elseif ($cfg.proxy -and $cfg.proxy.api_key) {
  $cfg.proxy.api_key
} else {
  $cfg.api_key
}

$headers = @{
  "Authorization" = "Bearer $token"
  "x-admin-token" = $token
}
$baseUrl = "http://127.0.0.1:$port/api"

try {
  $resp = Invoke-RestMethod -Uri "$baseUrl/accounts" -Headers $headers -TimeoutSec 5
} catch {
  Write-Output "ERROR: Antigravity-Manager API (port $port) unreachable: $($_.Exception.Message)"
  exit 1
}

$rawList = if ($resp -is [array]) { $resp } elseif ($resp.accounts) { $resp.accounts } else { @($resp) }
$accounts = @($rawList | Sort-Object { [string]$_.email })

function Get-ModelPct($acc, [string[]]$patterns) {
  if (-not $acc.quota -or -not $acc.quota.models) { return $null }
  foreach ($pat in $patterns) {
    $m = $acc.quota.models | Where-Object { $_.name -like $pat } | Select-Object -First 1
    if ($null -ne $m -and $null -ne $m.percentage) {
      return [int]$m.percentage
    }
  }
  return $null
}

function Format-QuotaBar([double]$pct, [int]$width = 10) {
  $clamped = [Math]::Max(0, [Math]::Min(100, $pct))
  $filled = [int][Math]::Round(($clamped / 100.0) * $width)
  if ($clamped -gt 0 -and $filled -eq 0) { $filled = 1 }
  if ($clamped -lt 100 -and $filled -eq $width) { $filled = $width - 1 }
  return ([string]::new([char]0x2588, $filled) + [string]::new([char]0x2591, $width - $filled))
}

function Format-AccLine([int]$idx, $acc) {
  $tier = if ($acc.quota -and $acc.quota.subscription_tier) { $acc.quota.subscription_tier } else { "?" }
  $gPct = Get-ModelPct $acc @("gemini-helium-medium", "gemini-helium*", "gemini-4-hydrogen-medium", "gemini-4-*", "gemini-*")
  $cPct = Get-ModelPct $acc @("claude-sonnet-*", "claude-opus-*", "claude-*")
  $qParts = @()
  if ($null -ne $gPct) { $qParts += "G:$(Format-QuotaBar $gPct) $gPct%" }
  if ($null -ne $cPct) { $qParts += "C:$(Format-QuotaBar $cPct) $cPct%" }

  $flags = @()
  if ($acc.is_current) { $flags += "✅ فعلی" }
  if ($acc.banned) { $flags += "🚫 بن" }
  elseif ($acc.disabled) { $flags += "⛔ غیرفعال" }
  $flagStr = if ($flags.Count -gt 0) { " (" + ($flags -join "، ") + ")" } else { "" }

  $headerLine = "$([char]0x200E)$idx. $($acc.email) [$tier]$flagStr"
  if ($qParts.Count -gt 0) {
    return "$headerLine`n$([char]0x200E)$($qParts -join ' | ')"
  }
  return $headerLine
}

switch ($Action.ToLowerInvariant()) {
  "list" {
    $curIdx = 0
    $curAcc = $null
    for ($i = 0; $i -lt $accounts.Count; $i++) {
      if ($accounts[$i].is_current) {
        $curIdx = $i + 1
        $curAcc = $accounts[$i]
        break
      }
    }
    if ($curAcc) {
      Write-Output "اکانت فعلی: #$curIdx — $($curAcc.email)"
    } else {
      Write-Output "اکانت فعلی: نامشخص"
    }
    Write-Output ""
    for ($i = 0; $i -lt $accounts.Count; $i++) {
      Write-Output (Format-AccLine ($i + 1) $accounts[$i])
    }
  }

  "switch" {
    if (-not $Target) {
      Write-Output "ERROR: شماره یا ایمیل اکانت مشخص نشده است."
      exit 1
    }

    $chosen = $null
    $chosenNum = 0
    if ($Target -match '^\d+$') {
      $num = [int]$Target
      if ($num -lt 1 -or $num -gt $accounts.Count) {
        Write-Output "ERROR: شماره نامعتبر ($num). عدد بین 1 تا $($accounts.Count) انتخاب کنید."
        exit 1
      }
      $chosen = $accounts[$num - 1]
      $chosenNum = $num
    } else {
      for ($i = 0; $i -lt $accounts.Count; $i++) {
        if ($accounts[$i].email -like "*$Target*") {
          $chosen = $accounts[$i]
          $chosenNum = $i + 1
          break
        }
      }
      if (-not $chosen) {
        Write-Output "ERROR: اکانتی مطابق '$Target' پیدا نشد."
        exit 1
      }
    }

    if ($chosen.banned) {
      Write-Output "ERROR: اکانت #$chosenNum ($($chosen.email)) بن شده است."
      exit 1
    }

    $body = @{
      accountId = [string]$chosen.id
      targetIde = "agy"
    } | ConvertTo-Json -Compress

    try {
      Invoke-RestMethod -Uri "$baseUrl/accounts/switch" -Method Post -Headers $headers -ContentType "application/json" -Body $body -TimeoutSec 10 | Out-Null
    } catch {
      Write-Output "ERROR: سوییچ ناموفق بود: $($_.Exception.Message)"
      exit 1
    }

    Write-Output "✅ سوییچ انجام شد به #${chosenNum}: $($chosen.email)"
  }

  default {
    Write-Output "Usage: agy-switch.ps1 [list | switch <number|email>]"
    exit 1
  }
}
