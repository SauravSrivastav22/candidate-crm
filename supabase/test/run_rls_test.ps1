# Local RLS test: throwaway postgres:16-alpine container (no published port), removed afterwards.
# Never touches any other container or volume. Exit code 0 = all checks passed.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$name = 'crm-rls-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$code = 1
try {
    docker run -d --rm --name $name --memory 256m -e POSTGRES_PASSWORD=throwaway-test-only postgres:16-alpine | Out-Null
    for ($i = 0; $i -lt 60; $i++) {
        docker exec $name pg_isready -U postgres -h 127.0.0.1 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Milliseconds 500
    }
    Start-Sleep -Seconds 1
    $ErrorActionPreference = 'Continue'  # psql NOTICEs go to stderr; the exit code decides
    docker exec $name createdb -U postgres upgrade 2>&1 | Out-Null
    $scenarios = @(
        # A: fresh install (schema run twice = idempotent), then every access rule
        @{ db = 'postgres'; files = @("$here\stub_supabase.sql", "$here\..\schema.sql", "$here\..\schema.sql", "$here\test_rls.sql") },
        # B: in-place upgrade from the first released schema
        @{ db = 'upgrade'; files = @("$here\stub_supabase.sql", "$here\schema_v1.sql", "$here\upgrade_seed.sql", "$here\..\schema.sql", "$here\upgrade_check.sql") }
    )
    foreach ($sc in $scenarios) {
        foreach ($f in $sc.files) {
            Write-Host "--- [$($sc.db)] $(Split-Path -Leaf $f)"
            Get-Content -Raw $f | docker exec -i $name psql -X -q -v ON_ERROR_STOP=1 -U postgres -d $sc.db 2>&1 | ForEach-Object { "$_" }
            if ($LASTEXITCODE -ne 0) { throw "failed in [$($sc.db)] $f" }
        }
    }
    $code = 0
}
catch { Write-Host "RLS TEST FAILED: $_" }
finally {
    docker rm -f $name 2>$null | Out-Null
}
exit $code
