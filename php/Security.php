<?php

namespace VisualDiffMerge;

/**
 * Security utilities for Visual Diff Merge
 */
class Security
{
    /**
     * Redirects followed by fetchRemoteUrl(), each one checked again
     */
    const MAX_REDIRECTS = 5;

    /**
     * Largest response read by fetchRemoteUrl(), in bytes
     */
    const MAX_URL_BYTES = 10485760;

    /**
     * IPv4 ranges a client-supplied URL may not reach (private, loopback,
     * link-local, carrier-grade NAT, documentation, multicast, reserved).
     */
    const BLOCKED_IPV4_RANGES = [
        '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
        '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
        '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'
    ];

    /**
     * IPv6 ranges a client-supplied URL may not reach. IPv4-mapped addresses
     * (::ffff:0:0/96) are checked against the IPv4 list instead.
     */
    const BLOCKED_IPV6_RANGES = [
        '::/127', '64:ff9b::/96', '64:ff9b:1::/48', '100::/64', '2001::/32', '2001:db8::/32',
        '2002::/16', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8'
    ];

    /**
     * Check if a path is allowed based on configuration
     *
     * @param string $path The path to check
     * @return bool True if path is allowed, false otherwise
     */
    public static function isPathAllowed($path)
    {
        // Only plain filesystem paths: no stream wrappers (php://, phar://, file://...), no NUL byte
        if (
            !is_string($path) || $path === '' || strpos($path, "\0") !== false ||
            preg_match('#^[a-z][a-z0-9+.-]*://#i', $path)
        ) {
            return false;
        }

        // Get allowed directories from configuration
        $config = Config::get();
        $allowedDirs = isset($config['php']['security']['allowedDirectories'])
            ? $config['php']['security']['allowedDirectories']
            : [];

        // If no allowed directories specified, default to application root
        if (empty($allowedDirs)) {
            $allowedDirs = [realpath(__DIR__ . '/..')];
        }

        // Normalize path
        $normalizedPath = realpath($path);
        if ($normalizedPath === false) {
            // Path doesn't exist yet - check parent directory
            $normalizedPath = realpath(dirname($path));
            if ($normalizedPath === false) {
                return false; // Neither file nor parent dir exists
            }
        }

        // Check if path is within any allowed directory
        foreach ($allowedDirs as $dir) {
            $normalizedDir = is_string($dir) && $dir !== '' ? realpath($dir) : false;
            if ($normalizedDir && self::isWithinDirectory($normalizedPath, $normalizedDir)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Whether a resolved path is a directory or lies inside it. A plain prefix
     * test would accept /var/www/app-private for /var/www/app.
     *
     * @param string $path Resolved path (realpath)
     * @param string $dir Resolved directory (realpath)
     * @return bool
     */
    private static function isWithinDirectory($path, $dir)
    {
        if (DIRECTORY_SEPARATOR === '\\') {
            // Windows paths are case-insensitive
            $path = strtolower($path);
            $dir = strtolower($dir);
        }

        $dir = rtrim($dir, '/\\');

        return $path === $dir || strpos($path, $dir . DIRECTORY_SEPARATOR) === 0;
    }

    /**
     * Check a URL supplied by a client before the server fetches it: http or
     * https only, and every address the host resolves to must be public, unless
     * php.security.allowPrivateUrls is true.
     *
     * @param string $url The URL to check
     * @return array Parsed URL parts plus 'ip', the address to connect to
     * @throws \Exception If the URL is refused
     */
    public static function checkRemoteUrl($url)
    {
        if (!is_string($url) || $url === '' || strlen($url) > 2048 || preg_match('/[\x00-\x20\x7f]/', $url)) {
            throw new \Exception('Invalid URL format');
        }

        if (!preg_match('#^https?://#i', $url)) {
            throw new \Exception('Only http and https URLs are allowed');
        }

        $parts = parse_url($url);
        if ($parts === false || empty($parts['host'])) {
            throw new \Exception('Invalid URL format');
        }

        $parts['scheme'] = strtolower($parts['scheme']);

        if (isset($parts['user']) || isset($parts['pass'])) {
            throw new \Exception('URLs with credentials are not allowed');
        }

        $host = strtolower(trim($parts['host'], '[]'));
        $addresses = self::resolveHost($host);
        if (empty($addresses)) {
            throw new \Exception('Unable to resolve host: ' . $host);
        }

        if (!Config::get('php.security.allowPrivateUrls', false)) {
            foreach ($addresses as $address) {
                if (!self::isPublicIp($address)) {
                    throw new \Exception('URL points to a private or reserved network address');
                }
            }
        }

        $parts['host'] = $host;
        $parts['ip'] = $addresses[0];

        return $parts;
    }

    /**
     * Fetch a URL supplied by a client. Each request goes to the address that
     * checkRemoteUrl() approved (no second DNS lookup), and redirects are
     * followed by hand so that every hop is checked too.
     *
     * @param string $url The URL to fetch
     * @param int $timeout Timeout per request, in seconds
     * @return string The response body
     * @throws \Exception If the URL is refused or cannot be fetched
     */
    public static function fetchRemoteUrl($url, $timeout = 15)
    {
        for ($hop = 0; $hop <= self::MAX_REDIRECTS; $hop++) {
            $target = self::checkRemoteUrl($url);

            $ip = $target['ip'];
            $port = isset($target['port']) ? ':' . $target['port'] : '';
            $hostHeader = (strpos($target['host'], ':') !== false ? '[' . $target['host'] . ']' : $target['host']) . $port;
            $connectUrl = $target['scheme'] . '://'
                . (strpos($ip, ':') !== false ? '[' . $ip . ']' : $ip) . $port
                . (isset($target['path']) && $target['path'] !== '' ? $target['path'] : '/')
                . (isset($target['query']) ? '?' . $target['query'] : '');

            $context = stream_context_create([
                'http' => [
                    'method' => 'GET',
                    'header' => "Host: {$hostHeader}\r\nUser-Agent: Visual-Diff-Merge/1.0\r\n",
                    'timeout' => $timeout,
                    'follow_location' => 0,
                    'ignore_errors' => true
                ],
                'ssl' => [
                    // Certificate and SNI checked against the host name, not the address
                    'peer_name' => $target['host'],
                    'verify_peer' => true,
                    'verify_peer_name' => true
                ]
            ]);

            $stream = @fopen($connectUrl, 'rb', false, $context);
            if ($stream === false) {
                $error = error_get_last();
                throw new \Exception($error['message'] ?? 'Connection failed');
            }

            $meta = stream_get_meta_data($stream);
            $body = stream_get_contents($stream, self::MAX_URL_BYTES + 1);
            fclose($stream);

            // The headers of the last response are the ones that count
            $status = 0;
            $location = null;
            foreach ((array) ($meta['wrapper_data'] ?? []) as $header) {
                if (preg_match('#^HTTP/\S+\s+(\d{3})#', $header, $match)) {
                    $status = (int) $match[1];
                    $location = null;
                } elseif (stripos($header, 'Location:') === 0) {
                    $location = trim(substr($header, 9));
                }
            }

            if ($status >= 300 && $status < 400 && $location !== null && $location !== '') {
                $url = self::resolveRedirect($target, $location);
                continue;
            }

            if ($status >= 400) {
                throw new \Exception('HTTP error ' . $status);
            }

            if ($body === false) {
                throw new \Exception('Unable to read the response');
            }

            if (strlen($body) > self::MAX_URL_BYTES) {
                throw new \Exception('Response is larger than ' . (self::MAX_URL_BYTES / 1048576) . ' MB');
            }

            return $body;
        }

        throw new \Exception('Too many redirects');
    }

    /**
     * Turn a Location header into an absolute URL
     *
     * @param array $base Parts of the URL that answered with the redirect
     * @param string $location The Location header value
     * @return string
     */
    private static function resolveRedirect(array $base, $location)
    {
        if (preg_match('#^[a-z][a-z0-9+.-]*:#i', $location)) {
            return $location;
        }

        if (strpos($location, '//') === 0) {
            return $base['scheme'] . ':' . $location;
        }

        $origin = $base['scheme'] . '://'
            . (strpos($base['host'], ':') !== false ? '[' . $base['host'] . ']' : $base['host'])
            . (isset($base['port']) ? ':' . $base['port'] : '');

        if (strpos($location, '/') === 0) {
            return $origin . $location;
        }

        $path = isset($base['path']) ? $base['path'] : '/';
        $directory = substr($path, 0, (int) strrpos($path, '/') + 1);

        return $origin . ($directory !== '' ? $directory : '/') . $location;
    }

    /**
     * IPv4 and IPv6 addresses of a host
     *
     * @param string $host Host name or IP address
     * @return string[]
     */
    private static function resolveHost($host)
    {
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return [$host];
        }

        $addresses = [];
        $ipv4 = @gethostbynamel($host);
        if (is_array($ipv4)) {
            $addresses = $ipv4;
        }

        if (function_exists('dns_get_record')) {
            $records = @dns_get_record($host, DNS_AAAA);
            foreach (is_array($records) ? $records : [] as $record) {
                if (!empty($record['ipv6'])) {
                    $addresses[] = $record['ipv6'];
                }
            }
        }

        return array_values(array_unique($addresses));
    }

    /**
     * Whether an address is on the public internet
     *
     * @param string $ip IPv4 or IPv6 address
     * @return bool
     */
    private static function isPublicIp($ip)
    {
        $binary = @inet_pton($ip);
        if ($binary === false) {
            return false;
        }

        if (strlen($binary) === 16) {
            // IPv4-mapped IPv6 address: judge the embedded IPv4 address
            if (substr($binary, 0, 12) === str_repeat("\0", 10) . "\xff\xff") {
                return self::isPublicIp(inet_ntop(substr($binary, 12)));
            }
            $ranges = self::BLOCKED_IPV6_RANGES;
        } else {
            $ranges = self::BLOCKED_IPV4_RANGES;
        }

        foreach ($ranges as $range) {
            if (self::ipInRange($binary, $range)) {
                return false;
            }
        }

        return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
    }

    /**
     * Whether a packed address lies in a CIDR range of the same family
     *
     * @param string $binary Address packed by inet_pton()
     * @param string $range CIDR range, such as 10.0.0.0/8
     * @return bool
     */
    private static function ipInRange($binary, $range)
    {
        list($subnet, $bits) = explode('/', $range);
        $subnet = inet_pton($subnet);
        if ($subnet === false || strlen($subnet) !== strlen($binary)) {
            return false;
        }

        $bits = (int) $bits;
        $bytes = intdiv($bits, 8);
        if (substr($binary, 0, $bytes) !== substr($subnet, 0, $bytes)) {
            return false;
        }

        $rest = $bits % 8;
        if ($rest === 0) {
            return true;
        }

        $mask = (0xff << (8 - $rest)) & 0xff;

        return (ord($binary[$bytes]) & $mask) === (ord($subnet[$bytes]) & $mask);
    }

    /**
     * Validate the current request for CSRF protection
     *
     * @return bool True if valid, exits with error if invalid
     */
    public static function validateRequest()
    {
        // If CSRF protection is enabled in config
        $config = Config::get();
        if (
            !empty($config['php']['security']['csrfProtection']) &&
            (!isset($_POST['csrfToken']) || $_POST['csrfToken'] !== $_SESSION['csrfToken'])
        ) {
            exit(json_encode(['success' => false, 'message' => 'Invalid security token']));
        }
        return true;
    }

    /**
     * Generate a CSRF token and store it in the session
     *
     * @return string The generated token
     */
    public static function generateCsrfToken()
    {
        if (!isset($_SESSION['csrfToken'])) {
            $_SESSION['csrfToken'] = bin2hex(random_bytes(32));
        }
        return $_SESSION['csrfToken'];
    }
}
