$installer = Join-Path $PSScriptRoot "..\adb-install.ps1"

Describe "ADB install transport selection" {
    BeforeEach {
        $scriptPath = Join-Path $TestDrive "adb-install.ps1"
        Copy-Item $installer $scriptPath
        $apkDir = Join-Path $TestDrive "classwiz-calculator\app\build\outputs\apk\debug"
        New-Item -ItemType Directory -Force $apkDir | Out-Null
        Set-Content (Join-Path $apkDir "app-debug.apk") "test"
        $global:adbCalls = @()
        $global:adbState = "device"
        $global:adbTcpipExit = 0
        Mock Read-Host { "YES" }
        function global:adb {
            $global:adbCalls += ,@($args)
            $global:LASTEXITCODE = 0
            if ($args -contains "tcpip") { $global:LASTEXITCODE = $global:adbTcpipExit }
            if ($args -contains "get-state") { return $global:adbState }
            return "OK"
        }
    }

    AfterEach {
        Remove-Item function:\adb
        Remove-Variable adbCalls, adbState, adbTcpipExit -Scope Global
    }

    It "preserves the default USB selection" {
        & $scriptPath -App classwiz -Build false
        ($global:adbCalls | Where-Object { $_ -contains "install" }) -join " " |
            Should Match "^install -r "
    }

    It "selects an explicitly specified USB device" {
        & $scriptPath -App classwiz -Build false -Device "usb-serial"
        ($global:adbCalls | Where-Object { $_ -contains "install" }) -join " " |
            Should Match "^-s usb-serial install -r "
    }

    It "selects the wireless device for wait and install" {
        & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42:37001"
        ($global:adbCalls | Where-Object { $_ -contains "connect" }) -join " " |
            Should Be "connect 192.168.1.42:37001"
        ($global:adbCalls | Where-Object { $_ -contains "wait-for-device" }) -join " " |
            Should Be "-s 192.168.1.42:37001 wait-for-device"
        ($global:adbCalls | Where-Object { $_ -contains "install" }) -join " " |
            Should Match "^-s 192.168.1.42:37001 install -r "
    }

    It "enables TCP/IP on the selected USB device and defaults to port 5555" {
        & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi -Device "usb-serial"
        ($global:adbCalls | Where-Object { $_ -contains "tcpip" }) -join " " |
            Should Be "-s usb-serial tcpip 5555"
        ($global:adbCalls | Where-Object { $_ -contains "connect" }) -join " " |
            Should Be "connect 192.168.1.42:5555"
    }

    It "uses the single USB transport when no serial is specified" {
        & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi
        ($global:adbCalls | Where-Object { $_ -contains "tcpip" }) -join " " |
            Should Be "-d tcpip 5555"
        Assert-MockCalled Read-Host -Times 1 -Exactly -Scope It
    }

    It "does not enable Wi-Fi when the warning is declined" {
        Mock Read-Host { "no" }
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi } |
            Should Throw
        @($global:adbCalls | Where-Object { $_ -contains "tcpip" }).Count | Should Be 0
        @($global:adbCalls | Where-Object { $_ -contains "connect" }).Count | Should Be 0
    }

    It "does not enable Wi-Fi for an empty confirmation" {
        Mock Read-Host { "" }
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi } |
            Should Throw
        @($global:adbCalls | Where-Object { $_ -contains "tcpip" }).Count | Should Be 0
    }

    It "allows explicit acknowledgement without prompting" {
        Mock Write-Warning {}
        & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi -AcceptInsecureWifi
        Assert-MockCalled Read-Host -Times 0 -Exactly -Scope It
        Assert-MockCalled Write-Warning -Times 1 -Exactly -Scope It -ParameterFilter {
            $Message -match "unencrypted" -and $Message -match "without authorization"
        }
        @($global:adbCalls | Where-Object { $_ -contains "tcpip" }).Count | Should Be 1
    }

    It "stops when enabling TCP/IP fails" {
        $global:adbTcpipExit = 1
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -EnableWifi } |
            Should Throw
        ($global:adbCalls | Where-Object { $_ -contains "tcpip" }) -join " " |
            Should Be "-d tcpip 5555"
        @($global:adbCalls | Where-Object { $_ -contains "connect" }).Count | Should Be 0
        @($global:adbCalls | Where-Object { $_ -contains "install" }).Count | Should Be 0
    }

    It "stops if connect reports success but the wireless device is unavailable" {
        $global:adbState = "offline"
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" } |
            Should Throw
        @($global:adbCalls | Where-Object { $_ -contains "install" }).Count | Should Be 0
    }

    It "rejects invalid Wi-Fi setup arguments" {
        { & $scriptPath -App classwiz -Build false -EnableWifi } | Should Throw
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42:65536" } | Should Throw
        { & $scriptPath -App classwiz -Build false -WifiAddress "192.168.1.42" -Device "usb-serial" } | Should Throw
        { & $scriptPath -App classwiz -Build false -AcceptInsecureWifi } | Should Throw
    }
}
