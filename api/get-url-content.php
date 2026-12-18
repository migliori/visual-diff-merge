<?php

/**
 * Visual Diff Merge - Get URL Content Endpoint
 *
 * This script provides a secure way to fetch content from URLs,
 * helping to overcome CORS limitations for client-side requests.
 */

// Load the composer autoloader (package-internal when installed from source,
// host-provided when installed via composer)
require_once __DIR__ . '/../php/autoload-resilient.php';

use VisualDiffMerge\Config;
use VisualDiffMerge\Security;

// Initialize config
Config::init();

// Start session if not already started
if (session_status() === PHP_SESSION_NONE) {
    session_start();
}

// Set headers for JSON response
header('Content-Type: application/json');

// Get the URL parameter
$url = isset($_GET['url']) ? $_GET['url'] : '';

// If no URL provided, return error
if (empty($url)) {
    echo json_encode([
        'success' => false,
        'error' => 'No URL provided'
    ]);
    exit;
}

// Fetch the URL: public http(s) only, no local files or php:// streams,
// no private network addresses, every redirect checked (see Security::fetchRemoteUrl)
try {
    $content = Security::fetchRemoteUrl($url);
} catch (Exception $e) {
    echo json_encode([
        'success' => false,
        'error' => 'Error fetching URL: ' . $e->getMessage()
    ]);
    exit;
}

// Return the content
echo json_encode([
    'success' => true,
    'content' => $content,
    'url' => $url
]);
