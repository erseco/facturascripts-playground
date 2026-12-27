<?php

// E2E fixture for tests/e2e/mysql-shim-candidate.spec.mjs. Answers in JSON which
// library FacturaScripts' own connection uses, and what the statements of a step
// give on it: rows, affected rows or a MySQL error. The test writes them in
// statements.json when it makes the plugin.
error_reporting(E_ALL & ~E_DEPRECATED);
require dirname(__DIR__, 2) . '/config.php';
require dirname(__DIR__, 2) . '/vendor/autoload.php';

use FacturaScripts\Core\Base\DataBase;

// The same checksum as scripts/fetch-mysql-shim.sh, over the files that are here
// now. mysqli.php is the playground's own and joins them later.
function installedChecksum(string $directory): string
{
    $files = [];
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS)) as $file) {
        $path = './' . substr($file->getPathname(), strlen($directory) + 1);
        if ($file->getExtension() === 'php' && $path !== './mysqli.php') {
            $files[$path] = hash_file('sha256', $file->getPathname());
        }
    }
    ksort($files, SORT_STRING);
    $list = '';
    foreach ($files as $path => $checksum) {
        $list .= "$checksum  $path\n";
    }

    return hash('sha256', $list);
}

$db = new DataBase();
$db->connect();
$link = (new ReflectionProperty(DataBase::class, 'link'))->getValue();

$statements = [];
foreach (json_decode(file_get_contents(__DIR__ . '/statements.json'), true) as $step => $list) {
    if ($step === ($_GET['step'] ?? '')) {
        $statements = $list;
    }
}

$answers = [];
foreach ($statements as $sql) {
    $result = $link->query($sql);
    $answers[] = match ($result) {
        false => ['error' => $link->errno],
        true => $link->affected_rows,
        default => $result->fetch_all(MYSQLI_NUM),
    };
}

$library = null;
if (class_exists('MysqlShim\Engine', false) === true && $link->engine() instanceof MysqlShim\Engine) {
    $file = (new ReflectionClass($link->engine()))->getFileName();
    $directory = dirname($file, 2);
    $library = [
        'file' => $file,
        'source' => json_decode(file_get_contents("$directory/SOURCE.json"), true),
        'sha256' => installedChecksum($directory),
        'statements' => array_sum($link->engine()->stats()),
    ];
}

header('Content-Type: application/json');
echo json_encode(['library' => $library, 'answers' => $answers], JSON_UNESCAPED_UNICODE);
