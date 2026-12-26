<?php

// Run by tests/db-mode.test.mjs: splitting a long INSERT must keep every row.
// The class is renamed because a PHP CLI usually has the real mysqli.
$source = file_get_contents(__DIR__ . '/../php/mysqli.php');
$class = substr($source, strpos($source, "class mysqli\n"));
eval(str_replace("class mysqli\n", "class PlaygroundMysqli\n", $class));
$batches = (new ReflectionMethod('PlaygroundMysqli', 'batches'))->getClosure();

$head = 'INSERT INTO t (`a`,`b`,`c`) VALUES';
$rows = [];
for ($i = 0; $i < 6000; $i++) {
    $rows[] = "($i,'a),(b;''x\\'y\\\\',-1.5)";
}
$all = implode(',', $rows);

$parts = $batches("$head $all");
$joined = implode(',', array_map(static fn ($part) => trim(substr($part, strlen($head))), $parts));
if (count($parts) < 2 || $joined !== $all) {
    exit('rows were lost');
}
foreach ([' ON DUPLICATE KEY UPDATE a = 1', ',(NOW(),1,2)'] as $tail) {
    if ($batches("$head $all$tail") !== ["$head $all$tail"]) {
        exit("changed a statement ending in $tail");
    }
}
echo 'ok';
